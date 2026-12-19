import sequelize from '../../db.js'
import type AudioEvidence from '../../models/AudioEvidence.js'
import type { AudioFailureReason } from '../../models/AudioEvidence.js'
import type AudioJob from '../../models/AudioJob.js'
import { AudioEvidenceRepository } from '../../repositories/AudioEvidenceRepository.js'
import { AudioTranscriptRepository } from '../../repositories/AudioTranscriptRepository.js'
import { classificarFalha, NOMES_PROVEDORES, semChaves, TranscriptionService, type Falha, type Provedor } from '../TranscriptionService.js'
import { Logger } from '../../utils/logger.js'
import { GeminiAudioTranscriber, OpenAIAudioTranscriber, ProviderCannotHandleError, type AudioSource, type ProviderResult } from './AudioProviders.js'
import { AudioRagIndexer } from './AudioRagIndexer.js'
import { TransientJobError, type JobContext, type JobHandler } from './AudioWorker.js'
import { hasSpeech } from './transcriptionEngine.js'

const log = new Logger()

/** Falha definitiva (ou a última tentativa de uma transitória) com o motivo para a tela. */
export class TranscriptionFailure extends Error {
  constructor(
    public readonly reason: AudioFailureReason,
    message: string
  ) {
    super(message)
    this.name = 'TranscriptionFailure'
  }
}

/** Mensagens da tela do áudio (diferentes das do ditado, que falam em "digitar a pergunta"). */
export function failureMessage(reason: AudioFailureReason, provedores = ''): string {
  const quem = provedores ? ` (${provedores})` : ''
  switch (reason) {
    case 'quota':
      return `O limite de uso do serviço de transcrição${quem} acabou. Tente de novo mais tarde; o administrador pode ampliar o plano do provedor.`
    case 'key':
      return `A chave de API do serviço de transcrição${quem} é inválida. Peça ao administrador para revisá-la em Config. LLMs.`
    case 'not_configured':
      return 'Transcrição indisponível: configure um modelo Gemini ou OpenAI em Config. LLMs.'
    case 'too_large_for_provider':
      return 'Nenhum provedor configurado aceita um áudio deste tamanho (a OpenAI aceita até 25 MB). Configure um modelo Gemini em Config. LLMs e tente de novo.'
    case 'invalid_audio':
      return 'O serviço de transcrição não conseguiu ler o áudio. Confira se o arquivo toca normalmente e envie de novo.'
    default:
      return 'O serviço de transcrição está fora do ar no momento. Tente de novo em instantes.'
  }
}

type Transcriber = { transcribe: typeof GeminiAudioTranscriber.transcribe }
const TRANSCRITORES: Record<Provedor['tipo'], Transcriber> = { gemini: GeminiAudioTranscriber, openai: OpenAIAudioTranscriber }

/**
 * Spec 007 — handler do job `transcription` (US1; research R2/R3).
 *
 * - Ordem de provedores igual à do ditado (TranscriptionService.provedores).
 * - Áudio `revisado` reprocessado sem substituir: refaz só a versão automática (a revisão fica).
 * - Demais casos: grava a automática, copia como revisada (revision 1) e recria os falantes.
 */
export const AudioTranscriptionJob: JobHandler = {
  async run(job: AudioJob, ctx: JobContext): Promise<void> {
    const audio = await AudioEvidenceRepository.findById(job.audio_id)
    if (!audio) return // excluído antes de rodar
    const manterRevisao = audio.status === 'revisado'
    if (!manterRevisao) await audio.update({ status: 'transcrevendo' })

    const resultado = await transcreverComProvedores(audio, ctx)
    await ctx.assertActive()

    const falou = hasSpeech(resultado.segments)
    const tinhaIndice = !!audio.rag_document_local_id
    await sequelize.transaction(async (transaction) => {
      if (manterRevisao) {
        await AudioTranscriptRepository.upsertVersion(audio.id, 'automatic', resultado.segments, { provider: resultado.provider, transaction })
        await AudioTranscriptRepository.ensureSpeakers(audio.id, resultado.segments.map((s) => s.speaker_key), transaction)
      } else {
        await AudioTranscriptRepository.clearAll(audio.id, transaction)
        await AudioTranscriptRepository.upsertVersion(audio.id, 'automatic', resultado.segments, { provider: resultado.provider, transaction })
        await AudioTranscriptRepository.upsertVersion(audio.id, 'revised', resultado.segments, { transaction })
        await AudioTranscriptRepository.ensureSpeakers(audio.id, resultado.segments.map((s) => s.speaker_key), transaction)
      }
      await audio.update(
        {
          status: manterRevisao ? 'revisado' : falou ? 'pronto_para_revisao' : 'sem_fala',
          detected_language: resultado.language,
          diarization: resultado.diarization,
          transcribed_by: resultado.provider,
          failure_reason: null,
          failure_message: null,
          ...(manterRevisao ? {} : { review_completed_at: null, last_reviewed_at: null, reviewed_by: null }),
        },
        { transaction }
      )
    })

    // Revisão substituída: a transcrição antiga não pode continuar respondendo no chat (FR-023)
    if (!manterRevisao && tinhaIndice) await AudioRagIndexer.unindex(audio)

    log.info('[AudioTranscriptionJob] transcrição concluída', {
      audioId: audio.id,
      provider: resultado.provider,
      segments: resultado.segments.length,
      speech: falou,
      keptRevision: manterRevisao,
    })
  },

  async onFinalFailure(job: AudioJob, error: unknown): Promise<void> {
    const audio = await AudioEvidenceRepository.findById(job.audio_id)
    if (!audio) return
    const reason: AudioFailureReason =
      error instanceof TranscriptionFailure ? error.reason : (error as { reason?: AudioFailureReason })?.reason ?? 'unavailable'
    const message = error instanceof TranscriptionFailure ? error.message : failureMessage(reason)
    await audio.update({
      status: audio.status === 'revisado' ? 'revisado' : 'falhou',
      failure_reason: reason,
      failure_message: message,
    })
  },
}

/** Tenta cada provedor na ordem; falha de um passa ao próximo (FR-012/FR-013). */
async function transcreverComProvedores(audio: AudioEvidence, ctx: JobContext): Promise<ProviderResult> {
  const provedores = await TranscriptionService.provedores()
  if (!provedores.length) throw new TranscriptionFailure('not_configured', failureMessage('not_configured'))

  const fonte: AudioSource = {
    audioId: audio.id,
    storageKey: audio.storage_key,
    mimeType: audio.mime_type,
    sizeBytes: audio.size_bytes,
    durationMs: audio.duration_ms,
  }
  const falhas: Array<{ tipo: Provedor['tipo']; falha: Falha | 'too_large' }> = []
  for (const provedor of provedores) {
    try {
      return await TRANSCRITORES[provedor.tipo].transcribe(fonte, provedor.apiKey, (window, windows) =>
        ctx.heartbeat({ window, windows })
      )
    } catch (error) {
      if (error instanceof ProviderCannotHandleError) {
        falhas.push({ tipo: provedor.tipo, falha: 'too_large' })
        continue
      }
      const falha = classificarFalha(error)
      falhas.push({ tipo: provedor.tipo, falha })
      // Só o tipo e a mensagem do provedor (sem chave); nunca o áudio nem o texto
      log.warn('[AudioTranscriptionJob] provedor falhou', {
        audioId: audio.id,
        provider: provedor.tipo,
        reason: falha,
        detail: semChaves(String((error as Error)?.message ?? error)).slice(0, 300),
      })
    }
  }

  const tem = (f: Falha | 'too_large') => falhas.some((x) => x.falha === f)
  const nomes = (f: Falha | 'too_large') => [...new Set(falhas.filter((x) => x.falha === f).map((x) => NOMES_PROVEDORES[x.tipo]))].join(' e ')
  if (tem('quota')) throw new TranscriptionFailure('quota', failureMessage('quota', nomes('quota')))
  if (tem('key')) throw new TranscriptionFailure('key', failureMessage('key', nomes('key')))
  if (tem('unavailable')) {
    // Fora do ar: vale tentar de novo (o worker repete até 3 vezes)
    throw Object.assign(new TransientJobError(failureMessage('unavailable')), { reason: 'unavailable' as AudioFailureReason })
  }
  throw new TranscriptionFailure('too_large_for_provider', failureMessage('too_large_for_provider'))
}
