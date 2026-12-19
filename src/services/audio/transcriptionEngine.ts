/**
 * Spec 007 (research R2) — partes puras da transcrição: janelas de tempo, leitura da resposta do
 * provedor e junção das janelas com remoção de duplicatas na sobreposição. Sem rede: testável direto.
 */
import { parseTimestamp } from '../../utils/timestamp.js'

export interface RawSegment {
  start_ms: number
  end_ms: number | null
  speaker_key: string
  text: string
  inaudible: boolean
}

export interface TranscriptionWindow {
  index: number
  /** início pedido ao provedor (inclui a sobreposição com a janela anterior) */
  startMs: number
  endMs: number
  /** onde a janela "começa de verdade" (sem a sobreposição) */
  boundaryMs: number
}

/** Janelas de `windowSeconds`, cada uma começando `overlapSeconds` antes da fronteira (menos a primeira). */
export function buildWindows(durationMs: number, windowSeconds: number, overlapSeconds: number): TranscriptionWindow[] {
  const w = windowSeconds * 1000
  const o = overlapSeconds * 1000
  const janelas: TranscriptionWindow[] = []
  for (let i = 0, fronteira = 0; fronteira < durationMs; i++, fronteira += w) {
    janelas.push({
      index: i,
      startMs: Math.max(0, fronteira - (i === 0 ? 0 : o)),
      endMs: Math.min(durationMs, fronteira + w),
      boundaryMs: fronteira,
    })
  }
  return janelas.length ? janelas : [{ index: 0, startMs: 0, endMs: Math.max(durationMs, 1), boundaryMs: 0 }]
}

/** "S2", "speaker 2", "Falante 2", "2" → "S2"; vazio → "S1". */
export function normalizeSpeaker(valor: unknown): string {
  const n = /(\d+)/.exec(String(valor ?? ''))?.[1]
  const num = n ? Math.min(Math.max(Number(n), 1), 99) : 1
  return `S${num}`
}

/** Tempo da resposta: "00:03:12", "03:12", "192" (segundos) ou número de segundos. */
export function parseTime(valor: unknown): number | null {
  if (typeof valor === 'number' && Number.isFinite(valor) && valor >= 0) return Math.round(valor * 1000)
  if (typeof valor !== 'string') return null
  const t = parseTimestamp(valor)
  if (t !== null) return t
  const s = Number(valor.replace(',', '.'))
  return Number.isFinite(s) && s >= 0 ? Math.round(s * 1000) : null
}

const TOLERANCIA_JANELA_MS = 5_000

/**
 * Lê a resposta JSON de uma janela: `{ language?, segments: [{ start, end, speaker, text, inaudible }] }`.
 * Descarta trechos com tempo fora da janela (o modelo não pode "inventar" minutagem) e texto vazio
 * sem a marca de inaudível.
 */
export function parseWindowResponse(
  json: unknown,
  janela: TranscriptionWindow
): { language: string | null; segments: RawSegment[] } {
  const obj = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>
  const lista = Array.isArray(obj['segments']) ? (obj['segments'] as unknown[]) : Array.isArray(json) ? (json as unknown[]) : []
  const segments: RawSegment[] = []
  for (const item of lista) {
    if (!item || typeof item !== 'object') continue
    const s = item as Record<string, unknown>
    const start = parseTime(s['start'])
    if (start === null) continue
    if (start < janela.startMs - TOLERANCIA_JANELA_MS || start > janela.endMs + TOLERANCIA_JANELA_MS) continue
    const fim = parseTime(s['end'])
    const inaudible = s['inaudible'] === true
    const text = typeof s['text'] === 'string' ? s['text'].trim() : ''
    if (!text && !inaudible) continue
    segments.push({
      start_ms: Math.max(0, start),
      end_ms: fim !== null && fim > start ? fim : null,
      speaker_key: normalizeSpeaker(s['speaker']),
      text: inaudible && /^\[?inaud[ií]vel\]?$/i.test(text) ? '' : text,
      inaudible,
    })
  }
  segments.sort((a, b) => a.start_ms - b.start_ms)
  const language = typeof obj['language'] === 'string' && obj['language'].trim() ? obj['language'].trim().slice(0, 16) : null
  return { language, segments }
}

const normalizar = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Junta as janelas em ordem. Na sobreposição (trechos da janela k que começam antes da fronteira),
 * descarta o que já veio na janela anterior: mesmo início (±3 s) ou texto igual/contido.
 */
export function mergeWindows(janelas: Array<{ window: TranscriptionWindow; segments: RawSegment[] }>, durationMs: number): RawSegment[] {
  const saida: RawSegment[] = []
  for (const { window, segments } of janelas) {
    for (const seg of segments) {
      if (window.index > 0 && seg.start_ms < window.boundaryMs) {
        const repetido = saida.some((ant) => {
          if (Math.abs(ant.start_ms - seg.start_ms) <= 3_000) return true
          const a = normalizar(ant.text)
          const b = normalizar(seg.text)
          return !!a && !!b && (a === b || a.includes(b) || b.includes(a))
        })
        if (repetido) continue
      }
      saida.push({ ...seg, start_ms: Math.min(seg.start_ms, durationMs) })
    }
  }
  saida.sort((a, b) => a.start_ms - b.start_ms)
  return saida
}

/** Há fala de verdade (não só trechos inaudíveis)? */
export function hasSpeech(segments: RawSegment[]): boolean {
  return segments.some((s) => !s.inaudible && s.text.trim().length > 0)
}

/** Falantes já vistos com um exemplo curto da primeira fala (continuidade entre janelas). */
export function speakerHints(segments: RawSegment[]): string {
  const vistos = new Map<string, string>()
  for (const s of segments) if (!vistos.has(s.speaker_key) && s.text) vistos.set(s.speaker_key, s.text.slice(0, 80))
  return [...vistos.entries()].map(([k, t]) => `${k}: "${t}"`).join('; ')
}

/** Final dos trechos da janela anterior, para o modelo continuar sem repetir. */
export function tailContext(segments: RawSegment[], n = 3): string {
  return segments
    .slice(-n)
    .map((s) => `${s.speaker_key}: ${s.text.slice(0, 120)}`)
    .join(' | ')
}
