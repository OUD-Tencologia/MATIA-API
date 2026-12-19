/** Spec 007 — worker da fila de áudio (research R1): concorrência, retentativas, jobs presos, cancelamento. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import sequelize from './helpers/registerAllModels.js'
import { criarAudio } from './helpers/audioFixtures.js'
import AudioJob from '../src/models/AudioJob.js'
import { AudioJobRepository, backoffMs } from '../src/repositories/AudioJobRepository.js'
import { AudioWorker, TransientJobError, type JobHandler } from '../src/services/audio/AudioWorker.js'

beforeAll(async () => {
  await sequelize.sync({ force: true })
})
afterAll(async () => {
  await sequelize.close()
})
beforeEach(async () => {
  AudioWorker.resetForTests()
  await AudioJob.destroy({ where: {} })
  process.env['AUDIO_WORKER_CONCURRENCY'] = '2'
})

const handler = (run: JobHandler['run']) => {
  const h = { run: vi.fn(run), onFinalFailure: vi.fn(async () => undefined) }
  AudioWorker.register('transcription', h)
  return h
}

async function novoJob() {
  const audio = await criarAudio()
  return AudioJobRepository.enqueue({ audioId: audio.id, kind: 'transcription' })
}

describe('AudioWorker', () => {
  it('roda o job pronto e marca done', async () => {
    const h = handler(async () => undefined)
    const job = await novoJob()
    await AudioWorker.drain()
    expect(h.run).toHaveBeenCalledTimes(1)
    const depois = await AudioJob.findByPk(job.id)
    expect(depois!.status).toBe('done')
    expect(depois!.attempts).toBe(1)
  })

  it('respeita a concorrência máxima (AUDIO_WORKER_CONCURRENCY)', async () => {
    let simultaneos = 0
    let maximo = 0
    handler(async () => {
      simultaneos++
      maximo = Math.max(maximo, simultaneos)
      await new Promise((r) => setTimeout(r, 20))
      simultaneos--
    })
    for (let i = 0; i < 5; i++) await novoJob()
    await AudioWorker.tick()
    expect(AudioWorker.runningCount()).toBe(2)
    await AudioWorker.drain()
    expect(maximo).toBe(2)
    expect(await AudioJob.count({ where: { status: 'done' } })).toBe(5)
  })

  it('falha transitória volta à fila com backoff; na 3ª tentativa vira falha definitiva', async () => {
    const h = handler(async () => {
      throw new TransientJobError('RAG fora do ar')
    })
    const job = await novoJob()

    await AudioWorker.drain()
    let j = (await AudioJob.findByPk(job.id))!
    expect(j.status).toBe('queued')
    expect(j.attempts).toBe(1)
    expect(j.run_after.getTime()).toBeGreaterThan(Date.now() + backoffMs(1) - 5_000)
    expect(h.onFinalFailure).not.toHaveBeenCalled()

    for (let tentativa = 2; tentativa <= 3; tentativa++) {
      await j.update({ run_after: new Date(Date.now() - 1000) })
      await AudioWorker.drain()
      j = (await AudioJob.findByPk(job.id))!
    }
    expect(j.status).toBe('failed')
    expect(j.attempts).toBe(3)
    expect(j.last_error).toContain('RAG fora do ar')
    expect(h.onFinalFailure).toHaveBeenCalledTimes(1)
  })

  it('falha não transitória é definitiva na primeira tentativa', async () => {
    const h = handler(async () => {
      throw new Error('áudio corrompido')
    })
    const job = await novoJob()
    await AudioWorker.drain()
    expect((await AudioJob.findByPk(job.id))!.status).toBe('failed')
    expect(h.onFinalFailure).toHaveBeenCalledTimes(1)
  })

  it('erro do handler não derruba o loop: os outros jobs continuam', async () => {
    let n = 0
    handler(async () => {
      n++
      if (n === 1) throw new Error('falhou um')
    })
    await novoJob()
    await novoJob()
    await AudioWorker.drain()
    expect(await AudioJob.count({ where: { status: 'done' } })).toBe(1)
    expect(await AudioJob.count({ where: { status: 'failed' } })).toBe(1)
  })

  it('job preso (reserva vencida) volta à fila no start', async () => {
    const job = await novoJob()
    await job.update({ status: 'running', attempts: 1, locked_until: new Date(Date.now() - 1000) })
    expect(await AudioJobRepository.requeueStale()).toBe(1)
    expect((await AudioJob.findByPk(job.id))!.status).toBe('queued')
  })

  it('job cancelado não é pego, e cancelamento durante a execução encerra sem marcar falha', async () => {
    const h = handler(async (_job, ctx) => {
      await AudioJobRepository.cancelForAudio(_job.audio_id)
      await ctx.assertActive()
    })
    const cancelado = await novoJob()
    await AudioJobRepository.cancelForAudio(cancelado.audio_id)
    const outro = await novoJob()
    await AudioWorker.drain()
    expect(h.run).toHaveBeenCalledTimes(1)
    expect((await AudioJob.findByPk(outro.id))!.status).toBe('cancelled')
    expect(h.onFinalFailure).not.toHaveBeenCalled()
  })

  it('heartbeat grava o progresso', async () => {
    handler(async (_job, ctx) => {
      await ctx.heartbeat({ window: 2, windows: 5 })
      const j = await AudioJob.findByPk(_job.id)
      expect(j!.progress).toEqual({ window: 2, windows: 5 })
    })
    await novoJob()
    await AudioWorker.drain()
  })
})
