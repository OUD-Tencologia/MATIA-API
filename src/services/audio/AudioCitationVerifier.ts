/**
 * Spec 007 (US6, research R8) — confere as citações de áudio numa resposta da IA contra a
 * transcrição revisada. Determinístico: a IA nunca decide o que o áudio "diz".
 *
 *   [hh:mm:ss] "texto"  →  minutagem existe e o texto bate: mantém
 *                          minutagem existe e o texto diverge: troca pelo texto exato (corrected)
 *                          minutagem não existe: tira a minutagem e registra aviso
 */
import { formatTimestamp, parseTimestamp } from '../../utils/timestamp.js'
import { findSegmentAt, type LookupSegment } from './segmentLookup.js'

export interface CitationAudio {
  audioId: string
  originalName: string
  durationMs: number
  segments: LookupSegment[]
}

export interface AudioCitation {
  audio_id: string
  original_name: string
  label: string
  text: string
  corrected: boolean
}

export interface VerifiedAnswer {
  text: string
  citations: AudioCitation[]
  warnings: string[]
}

/** Instrução acrescentada à pergunta enviada ao RAG quando a conversa tem áudio revisado. */
export const AUDIO_CITATION_INSTRUCTION =
  'Instrução sobre a gravação de áudio anexada: ao usar a transcrição, cite as falas literalmente, entre aspas, ' +
  'precedidas da minutagem que aparece na transcrição, no formato [hh:mm:ss] "fala exata". Não altere as palavras citadas.'

/** `[00:03:12] "…"`, `[03:12] Cliente: “…”` (até 60 caracteres entre a minutagem e as aspas). */
const CITACAO = /\[(\d{1,2}:\d{2}(?::\d{2})?)\]([^"“\n[\]]{0,60}?)(["“])([^"”\n]{1,2000})(["”])/g

export function normalize(t: string): string {
  return t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\[inaudivel\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function palavras(t: string): Set<string> {
  return new Set(normalize(t).split(' ').filter((p) => p.length > 2))
}

/** Semelhança simples (proporção das palavras da citação presentes no trecho). */
function semelhanca(citacao: string, trecho: string): number {
  const c = palavras(citacao)
  if (!c.size) return 0
  const t = palavras(trecho)
  let comuns = 0
  for (const p of c) if (t.has(p)) comuns++
  return comuns / c.size
}

/** A citação bate com o trecho (inteira ou parte dele, ou emendando com o trecho seguinte). */
function bate(citacao: string, trecho: string, seguinte?: string): boolean {
  const c = normalize(citacao)
  if (!c) return false
  const t = normalize(trecho)
  if (t.includes(c)) return true
  return !!seguinte && normalize(`${trecho} ${seguinte}`).includes(c)
}

export function verifyAudioCitations(answer: string, audios: CitationAudio[]): VerifiedAnswer {
  const citations: AudioCitation[] = []
  const warnings: string[] = []
  if (!audios.length || !answer) return { text: answer, citations, warnings }

  const text = answer.replace(CITACAO, (inteira, ts: string, meio: string, abre: string, citado: string, fecha: string) => {
    const ms = parseTimestamp(ts)
    if (ms === null) return inteira
    const label = formatTimestamp(ms)

    const candidatos = audios
      .map((a) => {
        const seg = findSegmentAt(a.segments, ms, a.durationMs)
        if (!seg) return null
        const i = a.segments.indexOf(seg)
        return { audio: a, seg, seguinte: a.segments[i + 1]?.text }
      })
      .filter((c): c is NonNullable<typeof c> => c !== null)

    if (!candidatos.length) {
      warnings.push(`A minutagem ${label} não existe na transcrição revisada; ela foi retirada da citação.`)
      return `${meio.trimStart()}${abre}${citado}${fecha}`.trimStart()
    }

    const exato = candidatos.find((c) => bate(citado, c.seg.text, c.seguinte))
    if (exato) {
      citations.push({ audio_id: exato.audio.audioId, original_name: exato.audio.originalName, label, text: citado, corrected: false })
      return inteira
    }

    // Texto divergente: usa o texto exato do trecho mais parecido (FR-031)
    const melhor = candidatos.reduce((a, b) => (semelhanca(citado, b.seg.text) > semelhanca(citado, a.seg.text) ? b : a))
    const correto = melhor.seg.inaudible && !melhor.seg.text ? '[inaudível]' : melhor.seg.text
    citations.push({ audio_id: melhor.audio.audioId, original_name: melhor.audio.originalName, label, text: correto, corrected: true })
    return `[${ts}]${meio}${abre}${correto}${fecha}`
  })

  return { text, citations, warnings }
}
