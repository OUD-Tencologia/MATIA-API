import type AudioJob from '../../models/AudioJob.js'
import type { AudioJobKind, AudioJobProgress } from '../../models/AudioJob.js'
import { AudioJobRepository } from '../../repositories/AudioJobRepository.js'
import { audioWorkerConcurrency } from '../../config/audio.js'
import { semChaves } from '../TranscriptionService.js'
import { Logger } from '../../utils/logger.js'

const log = new Logger()

/** Erro que vale tentar de novo (rede, cota momentânea, RAG fora do ar). Os demais são definitivos. */
export class TransientJobError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message)
    this.name = 'TransientJobError'
  }
}

/** O job foi cancelado (áudio excluído ou reprocessado) enquanto rodava: encerra sem marcar falha. */
export class JobCancelledError extends Error {
  constructor() {
    super('Job cancelado')
    this.name = 'JobCancelledError'
  }
}

export interface JobContext {
  /** Renova a reserva do job e, opcionalmente, grava o progresso ("Transcrevendo… 3/8") */
  heartbeat(progress?: AudioJobProgress | null): Promise<void>
  /** Lança JobCancelledError se o job não está mais valendo */
  assertActive(): Promise<void>
}

export interface JobHandler {
  run(job: AudioJob, ctx: JobContext): Promise<void>
  /** Chamado uma vez quando a falha é definitiva (sem mais tentativas): marca o áudio/análise como falhou */
  onFinalFailure(job: AudioJob, error: unknown): Promise<void>
}

const HEARTBEAT_MS = 60_000
const TICK_MS = 2_000

/**
 * Worker da fila de áudio (spec 007, research R1): roda dentro do processo da API, com
 * concorrência limitada, heartbeat e retentativas. Os handlers são registrados por tipo de job.
 * Logs só com ids e motivos — nunca texto da transcrição (Princípio VII).
 */
export class AudioWorker {
  private static handlers = new Map<AudioJobKind, JobHandler>()
  private static timer: NodeJS.Timeout | null = null
  private static running = new Set<Promise<void>>()
  private static ticking = false

  static register(kind: AudioJobKind, handler: JobHandler): void {
    this.handlers.set(kind, handler)
  }

  static async start(): Promise<void> {
    if (this.timer) return
    const devolvidos = await AudioJobRepository.requeueStale()
    if (devolvidos) log.info('[AudioWorker] jobs presos devolvidos à fila', { jobs: devolvidos })
    this.timer = setInterval(() => {
      void this.tick()
    }, TICK_MS)
    this.timer.unref?.()
    log.info('[AudioWorker] iniciado', { concurrency: audioWorkerConcurrency() })
  }

  /** Para de pegar jobs e espera os que estão rodando (o que sobrar volta à fila no próximo start). */
  static async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    await Promise.allSettled([...this.running])
  }

  /** Pega jobs até preencher as vagas livres. Público para os testes. */
  static async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      const vagas = audioWorkerConcurrency() - this.running.size
      if (vagas <= 0) return
      const jobs = await AudioJobRepository.claimNext(vagas)
      for (const job of jobs) {
        const p = this.execute(job).finally(() => this.running.delete(p))
        this.running.add(p)
      }
    } catch (err) {
      log.error('[AudioWorker] erro ao buscar jobs', err as Error)
    } finally {
      this.ticking = false
    }
  }

  /** Para os testes: roda tudo o que está pronto e espera terminar. */
  static async drain(): Promise<void> {
    for (let i = 0; i < 50; i++) {
      await this.tick()
      if (!this.running.size) return
      await Promise.allSettled([...this.running])
    }
  }

  static runningCount(): number {
    return this.running.size
  }

  private static async execute(job: AudioJob): Promise<void> {
    const handler = this.handlers.get(job.kind)
    const base = { jobId: job.id, audioId: job.audio_id, kind: job.kind, attempt: job.attempts }
    if (!handler) {
      await AudioJobRepository.fail(job, `Sem handler para ${job.kind}`, false)
      log.error('[AudioWorker] job sem handler', undefined, base)
      return
    }
    const batida = setInterval(() => {
      void AudioJobRepository.heartbeat(job.id).catch(() => undefined)
    }, HEARTBEAT_MS)
    batida.unref?.()
    const ctx: JobContext = {
      heartbeat: (progress) => AudioJobRepository.heartbeat(job.id, progress),
      assertActive: async () => {
        if (!(await AudioJobRepository.isActive(job.id))) throw new JobCancelledError()
      },
    }
    try {
      await handler.run(job, ctx)
      await AudioJobRepository.complete(job.id)
      log.info('[AudioWorker] job concluído', base)
    } catch (err) {
      if (err instanceof JobCancelledError) {
        log.info('[AudioWorker] job cancelado durante a execução', base)
        return
      }
      const transitoria = err instanceof TransientJobError
      const detalhe = semChaves(String((err as Error)?.message ?? err)).slice(0, 300)
      let definitiva = true
      try {
        definitiva = await AudioJobRepository.fail(job, detalhe, transitoria)
      } catch (e) {
        log.error('[AudioWorker] não foi possível registrar a falha do job', e as Error, base)
      }
      log.warn('[AudioWorker] job falhou', { ...base, transient: transitoria, final: definitiva, detail: detalhe })
      if (definitiva) {
        await handler.onFinalFailure(job, err).catch((e) =>
          log.error('[AudioWorker] erro ao marcar a falha definitiva', e as Error, base)
        )
      }
    } finally {
      clearInterval(batida)
    }
  }

  /** Só para testes: limpa os handlers registrados. */
  static resetForTests(): void {
    this.handlers.clear()
    this.running.clear()
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}
