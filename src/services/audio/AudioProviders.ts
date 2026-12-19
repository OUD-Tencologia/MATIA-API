import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { GoogleGenAI, Type } from '@google/genai'
import OpenAI, { toFile } from 'openai'
import { AUDIO_WINDOW_OVERLAP_SECONDS, audioWindowSeconds, OPENAI_MAX_AUDIO_BYTES } from '../../config/audio.js'
import { MinioService } from '../Minioservice.js'
import { formatTimestamp } from '../../utils/timestamp.js'
import {
  buildWindows,
  mergeWindows,
  parseWindowResponse,
  speakerHints,
  tailContext,
  type RawSegment,
  type TranscriptionWindow,
} from './transcriptionEngine.js'

/** O áudio a transcrever (o original fica no MinIO; nunca é alterado). */
export interface AudioSource {
  audioId: string
  storageKey: string
  mimeType: string
  sizeBytes: number
  durationMs: number
}

export interface ProviderResult {
  segments: RawSegment[]
  language: string | null
  diarization: boolean
  provider: string
}

export type ProgressFn = (window: number, windows: number) => Promise<void>

/** Este provedor não aceita o arquivo (ex.: OpenAI acima de 25 MB): passa ao próximo sem contar como falha do provedor. */
export class ProviderCannotHandleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProviderCannotHandleError'
  }
}

const GEMINI_MODEL = () => process.env['TRANSCRIBE_GEMINI_MODEL'] || 'gemini-2.5-flash'
const OPENAI_MODEL = () => process.env['TRANSCRIBE_OPENAI_MODEL'] || 'whisper-1'

const ESQUEMA_JANELA = {
  type: Type.OBJECT,
  properties: {
    language: { type: Type.STRING, description: 'Código ISO 639-1 do idioma falado (ex.: pt)' },
    segments: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          start: { type: Type.STRING, description: 'Início absoluto hh:mm:ss desde o começo do áudio' },
          end: { type: Type.STRING, description: 'Fim absoluto hh:mm:ss' },
          speaker: { type: Type.STRING, description: 'S1, S2, ...' },
          text: { type: Type.STRING },
          inaudible: { type: Type.BOOLEAN },
        },
        required: ['start', 'speaker', 'text', 'inaudible'],
      },
    },
  },
  required: ['segments'],
}

function promptDaJanela(janela: TranscriptionWindow, total: number, anteriores: RawSegment[]): string {
  const linhas = [
    'Você transcreve gravações usadas como prova em processos judiciais. Fidelidade é obrigatória.',
    `Transcreva SOMENTE o trecho do áudio entre ${formatTimestamp(janela.startMs)} e ${formatTimestamp(janela.endMs)} ` +
      `(parte ${janela.index + 1} de ${total}). Os tempos "start" e "end" são ABSOLUTOS, contados desde o início do áudio.`,
    'Divida a fala em trechos curtos (uma fala ou frase de um mesmo falante), cada um com o falante: S1, S2, S3...',
    'Escreva no idioma falado, sem traduzir, sem resumir, sem corrigir o que foi dito e sem comentários.',
    'Onde a fala não puder ser entendida, crie um trecho com inaudible=true e text vazio. Nunca adivinhe palavras.',
    'Se não houver fala nesse intervalo, devolva "segments" vazio.',
  ]
  const falantes = speakerHints(anteriores)
  if (falantes) linhas.push(`Falantes já identificados nas partes anteriores (mantenha os mesmos rótulos): ${falantes}.`)
  const fim = tailContext(anteriores)
  if (fim) linhas.push(`Final da parte anterior (não repita): ${fim}`)
  return linhas.join('\n')
}

/** Baixa o original do MinIO para um arquivo temporário (sem carregar 200 MB em memória). */
async function paraArquivoTemporario(fonte: AudioSource): Promise<{ arquivo: string; limpar: () => Promise<void> }> {
  const pasta = await mkdtemp(path.join(tmpdir(), 'matia-audio-'))
  const arquivo = path.join(pasta, `original.${fonte.storageKey.split('.').pop() ?? 'bin'}`)
  const { stream } = await MinioService.lerObjeto(fonte.storageKey)
  await pipeline(stream as NodeJS.ReadableStream, createWriteStream(arquivo))
  return { arquivo, limpar: () => rm(pasta, { recursive: true, force: true }) }
}

/**
 * Gemini (research R2): sobe o original uma vez para a Files API e transcreve em janelas de
 * tempo, com saída JSON estruturada. Apaga o arquivo da Files API ao terminar.
 */
export const GeminiAudioTranscriber = {
  async transcribe(fonte: AudioSource, apiKey: string, onProgress: ProgressFn): Promise<ProviderResult> {
    const ai = new GoogleGenAI({ apiKey })
    const { arquivo, limpar } = await paraArquivoTemporario(fonte)
    let nomeRemoto: string | undefined
    try {
      let enviado = await ai.files.upload({ file: arquivo, config: { mimeType: fonte.mimeType, displayName: `matia-${fonte.audioId}` } })
      nomeRemoto = enviado.name
      for (let i = 0; enviado.state === 'PROCESSING' && i < 120; i++) {
        await new Promise((r) => setTimeout(r, 2_000))
        enviado = await ai.files.get({ name: nomeRemoto! })
      }
      if (enviado.state === 'FAILED') throw new Error('O Gemini não conseguiu processar o arquivo de áudio.')

      const janelas = buildWindows(fonte.durationMs, audioWindowSeconds(), AUDIO_WINDOW_OVERLAP_SECONDS)
      const resultados: Array<{ window: TranscriptionWindow; segments: RawSegment[] }> = []
      let idioma: string | null = null
      for (const janela of janelas) {
        await onProgress(janela.index + 1, janelas.length)
        const anteriores = resultados.flatMap((r) => r.segments)
        const resposta = await ai.models.generateContent({
          model: GEMINI_MODEL(),
          contents: [
            {
              role: 'user',
              parts: [{ fileData: { fileUri: enviado.uri!, mimeType: fonte.mimeType } }, { text: promptDaJanela(janela, janelas.length, anteriores) }],
            },
          ],
          config: { responseMimeType: 'application/json', responseSchema: ESQUEMA_JANELA, temperature: 0 },
        })
        let json: unknown = {}
        try {
          json = JSON.parse(resposta.text ?? '{}')
        } catch {
          throw new Error('Resposta do Gemini fora do formato esperado (JSON inválido).')
        }
        const lido = parseWindowResponse(json, janela)
        idioma = idioma ?? lido.language
        resultados.push({ window: janela, segments: lido.segments })
      }
      return { segments: mergeWindows(resultados, fonte.durationMs), language: idioma, diarization: true, provider: `gemini:${GEMINI_MODEL()}` }
    } finally {
      if (nomeRemoto) await ai.files.delete({ name: nomeRemoto }).catch(() => undefined)
      await limpar().catch(() => undefined)
    }
  },
}

/** Idioma do Whisper vem por extenso ("portuguese") → código curto quando conhecido. */
const IDIOMAS: Record<string, string> = { portuguese: 'pt', english: 'en', spanish: 'es', french: 'fr', italian: 'it', german: 'de' }

/**
 * OpenAI (research R3): só arquivos de até 25 MB; segmentos com tempo, sem separar falantes
 * (todos como S1; a tela avisa e a revisão corrige).
 */
export const OpenAIAudioTranscriber = {
  async transcribe(fonte: AudioSource, apiKey: string, onProgress: ProgressFn): Promise<ProviderResult> {
    if (fonte.sizeBytes > OPENAI_MAX_AUDIO_BYTES) {
      throw new ProviderCannotHandleError('A OpenAI aceita áudios de até 25 MB.')
    }
    await onProgress(1, 1)
    const buffer = await MinioService.lerBuffer(fonte.storageKey)
    const client = new OpenAI({ apiKey })
    const nome = `audio.${fonte.storageKey.split('.').pop() ?? 'mp3'}`
    const file = await toFile(buffer, nome, { type: fonte.mimeType })
    const resultado = (await client.audio.transcriptions.create({
      file,
      model: OPENAI_MODEL(),
      response_format: 'verbose_json',
      timestamp_granularities: ['segment'],
    } as any)) as unknown as { language?: string; segments?: Array<{ start: number; end: number; text: string }> }
    const segments: RawSegment[] = (resultado.segments ?? [])
      .map((s) => ({
        start_ms: Math.max(0, Math.round(s.start * 1000)),
        end_ms: s.end > s.start ? Math.round(s.end * 1000) : null,
        speaker_key: 'S1',
        text: String(s.text ?? '').trim(),
        inaudible: false,
      }))
      .filter((s) => s.text.length > 0)
    const lang = resultado.language ? (IDIOMAS[resultado.language.toLowerCase()] ?? resultado.language.slice(0, 16)) : null
    return { segments, language: lang, diarization: false, provider: `openai:${OPENAI_MODEL()}` }
  },
}
