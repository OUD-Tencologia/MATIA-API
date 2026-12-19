import { Op, type Transaction } from 'sequelize'
import sequelize from '../db.js'
import AudioJob, { AUDIO_JOB_MAX_ATTEMPTS, type AudioJobKind, type AudioJobProgress } from '../models/AudioJob.js'

/** Tempo que um job fica reservado sem heartbeat antes de voltar à fila (research R1). */
export const JOB_LOCK_MS = 5 * 60_000

/** Espera antes da nova tentativa: 30 s, 2 min, 8 min. */
export function backoffMs(tentativa: number): number {
  return 30_000 * 4 ** Math.max(0, tentativa - 1)
}

/**
 * Fila de áudio no Postgres (spec 007, research R1). `claimNext` usa FOR UPDATE SKIP LOCKED, então
 * várias réplicas podem consumir sem pegar o mesmo job. No SQLite dos testes, seleção simples.
 */
export class AudioJobRepository {
  static enqueue(
    data: { audioId: string; kind: AudioJobKind; analysisId?: string | null; runAfter?: Date },
    transaction?: Transaction
  ) {
    return AudioJob.create(
      {
        audio_id: data.audioId,
        kind: data.kind,
        analysis_id: data.analysisId ?? null,
        status: 'queued',
        attempts: 0,
        run_after: data.runAfter ?? new Date(),
      },
      { transaction }
    )
  }

  /** Reserva até `n` jobs prontos para rodar (marca running, attempts+1 e locked_until). */
  static async claimNext(n: number): Promise<AudioJob[]> {
    if (n <= 0) return []
    return sequelize.transaction(async (transaction) => {
      const agora = new Date()
      const postgres = sequelize.getDialect() === 'postgres'
      const prontos = await AudioJob.findAll({
        where: { status: 'queued', run_after: { [Op.lte]: agora } },
        order: [['run_after', 'ASC'], ['created_at', 'ASC']],
        limit: n,
        transaction,
        ...(postgres ? { lock: transaction.LOCK.UPDATE, skipLocked: true } : {}),
      })
      for (const job of prontos) {
        job.status = 'running'
        job.attempts = job.attempts + 1
        job.locked_until = new Date(agora.getTime() + JOB_LOCK_MS)
        await job.save({ transaction })
      }
      return prontos
    })
  }

  static async heartbeat(jobId: string, progress?: AudioJobProgress | null): Promise<void> {
    const campos: Record<string, unknown> = { locked_until: new Date(Date.now() + JOB_LOCK_MS) }
    if (progress !== undefined) campos['progress'] = progress
    await AudioJob.update(campos, { where: { id: jobId, status: 'running' } })
  }

  static async complete(jobId: string): Promise<void> {
    await AudioJob.update({ status: 'done', locked_until: null, last_error: null }, { where: { id: jobId } })
  }

  /**
   * Falha: transitória e com tentativas sobrando → volta à fila com backoff; senão `failed`.
   * Devolve true quando a falha é definitiva.
   */
  static async fail(job: AudioJob, error: string, transient: boolean): Promise<boolean> {
    const definitiva = !transient || job.attempts >= AUDIO_JOB_MAX_ATTEMPTS
    await AudioJob.update(
      definitiva
        ? { status: 'failed', locked_until: null, last_error: error.slice(0, 2000) }
        : { status: 'queued', locked_until: null, last_error: error.slice(0, 2000), run_after: new Date(Date.now() + backoffMs(job.attempts)) },
      { where: { id: job.id, status: 'running' } }
    )
    return definitiva
  }

  /** Jobs presos (reinício do container no meio do processamento) voltam à fila. */
  static async requeueStale(): Promise<number> {
    const [n] = await AudioJob.update(
      { status: 'queued', locked_until: null },
      { where: { status: 'running', locked_until: { [Op.lt]: new Date() } } }
    )
    return n
  }

  static async cancelForAudio(audioId: string, transaction?: Transaction): Promise<void> {
    await AudioJob.update(
      { status: 'cancelled', locked_until: null },
      { where: { audio_id: audioId, status: ['queued', 'running'] }, transaction }
    )
  }

  /** Job de transcrição em andamento do áudio (para o progresso "n/m"). */
  static activeTranscription(audioId: string) {
    return AudioJob.findOne({ where: { audio_id: audioId, kind: 'transcription', status: ['queued', 'running'] } })
  }

  static async activeTranscriptionsProgress(audioIds: string[]): Promise<Map<string, AudioJobProgress | null>> {
    const mapa = new Map<string, AudioJobProgress | null>()
    if (!audioIds.length) return mapa
    const jobs = await AudioJob.findAll({ where: { audio_id: audioIds, kind: 'transcription', status: ['queued', 'running'] } })
    for (const j of jobs) mapa.set(j.audio_id, j.progress ?? null)
    return mapa
  }

  static findById(id: string) {
    return AudioJob.findByPk(id)
  }

  /** O job ainda está valendo (não foi cancelado por exclusão/reprocessamento)? */
  static async isActive(jobId: string): Promise<boolean> {
    const job = await AudioJob.findByPk(jobId, { attributes: ['status'] })
    return job?.status === 'running'
  }
}
