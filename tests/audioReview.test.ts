/** Spec 007, T046 + T048 — revisão da transcrição e reprocessamento de áudio revisado. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import { BASE, aceitarTermo, buildAudioApp, enviar, novaConversa } from './helpers/audioApp.js'
import { criarTranscricao } from './helpers/audioFixtures.js'
import { wav } from './helpers/audioFiles.js'
import AudioEvidence from '../src/models/AudioEvidence.js'
import AudioEvidenceEvent from '../src/models/AudioEvidenceEvent.js'
import AudioJob from '../src/models/AudioJob.js'
import { AudioTranscriptRepository } from '../src/repositories/AudioTranscriptRepository.js'

let app: FastifyInstance
let atores: Actors
let seed = 1

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildAudioApp()
  atores = await createActors(app)
  await aceitarTermo(atores.userA.id)
})
afterAll(async () => {
  await app.close()
  await sequelize.close()
})

const TRECHOS = [
  { start_ms: 0, end_ms: 4000, speaker_key: 'S1', text: 'Alô, é o João?' },
  { start_ms: 5000, speaker_key: 'S2', text: 'Sim, sou eu.' },
  { start_ms: 192_000, speaker_key: 'S2', text: 'Eu paguei.' },
]

/** Áudio de 10 min pronto para revisão, com 2 falantes. */
async function audioPronto() {
  const conversa = await novaConversa(atores.userA.id, atores.userA.companyId)
  const r = await enviar(app, atores.userA.auth, conversa, { buffer: wav(1, 8000, seed++) })
  const id = r.json().data.id as string
  await AudioEvidence.update({ status: 'pronto_para_revisao', duration_ms: 600_000 }, { where: { id } })
  await AudioJob.update({ status: 'done' }, { where: { audio_id: id } })
  await criarTranscricao(id, TRECHOS)
  return id
}

const corpo = (over: Record<string, unknown> = {}) => ({
  base_revision: 1,
  complete_review: false,
  speakers: [
    { key: 'S1', display_name: null },
    { key: 'S2', display_name: null },
  ],
  segments: TRECHOS.map((t) => ({ start_ms: t.start_ms, end_ms: t.end_ms ?? null, speaker_key: t.speaker_key, text: t.text, inaudible: false })),
  ...over,
})

const salvar = (id: string, payload: object) => app.inject({ method: 'PUT', url: `${BASE}/${id}/transcript`, headers: atores.userA.auth, payload })
const transcricao = async (id: string, v = 'revised') =>
  (await app.inject({ method: 'GET', url: `${BASE}/${id}/transcript?version=${v}`, headers: atores.userA.auth })).json().data

describe('PUT /:id/transcript', () => {
  it('grava a revisada, incrementa a revisão e mantém a automática idêntica', async () => {
    const id = await audioPronto()
    const b = corpo()
    b.segments[2]!.text = 'Eu paguei tudo.'
    const r = await salvar(id, b)
    expect(r.statusCode).toBe(200)
    expect(r.json().data).toEqual({ revision: 2, status: 'pronto_para_revisao', reindex_queued: false })
    const rev = await transcricao(id)
    expect(rev.revision).toBe(2)
    expect(rev.segments[2].text).toBe('Eu paguei tudo.')
    const auto = await transcricao(id, 'automatic')
    expect(auto.segments.map((s: any) => s.text)).toEqual(TRECHOS.map((t) => t.text))
    expect(await AudioEvidenceEvent.count({ where: { audio_id: id, event: 'review_saved' } })).toBe(1)
    expect((await AudioEvidence.findByPk(id))!.last_reviewed_at).not.toBeNull()
  })

  it('base_revision antiga → 409 REVISION_CONFLICT com a revisão atual', async () => {
    const id = await audioPronto()
    await salvar(id, corpo())
    const r = await salvar(id, corpo())
    expect(r.statusCode).toBe(409)
    expect(r.json().error.code).toBe('REVISION_CONFLICT')
    expect(r.json().error.details.current_revision).toBe(2)
  })

  it('renomear um falante muda a exibição em todos os trechos dele', async () => {
    const id = await audioPronto()
    await salvar(id, corpo({ speakers: [{ key: 'S1', display_name: '  Advogada  ' }, { key: 'S2', display_name: 'Cliente — João' }] }))
    const rev = await transcricao(id)
    expect(rev.speakers).toEqual([
      { key: 'S1', auto_label: 'Falante 1', display_name: 'Advogada' },
      { key: 'S2', auto_label: 'Falante 2', display_name: 'Cliente — João' },
    ])
  })

  it('aceita um falante novo declarado (ex.: separar falantes que a OpenAI juntou)', async () => {
    const id = await audioPronto()
    const b = corpo({ speakers: [{ key: 'S1', display_name: null }, { key: 'S2', display_name: null }, { key: 'S3', display_name: 'Testemunha' }] })
    b.segments[1]!.speaker_key = 'S3'
    expect((await salvar(id, b)).statusCode).toBe(200)
    const rev = await transcricao(id)
    expect(rev.segments[1].speaker_key).toBe('S3')
    expect(rev.speakers.find((s: any) => s.key === 'S3').auto_label).toBe('Falante 3')
  })

  it.each([
    ['tempo além da duração', (b: any) => (b.segments[2].start_ms = 700_000)],
    ['tempo decrescente', (b: any) => { b.segments[0].start_ms = 3000; b.segments[1].start_ms = 1000 }],
    ['texto vazio sem inaudível', (b: any) => (b.segments[0].text = '   ')],
    ['falante inexistente', (b: any) => (b.segments[0].speaker_key = 'X9')],
    ['fim antes do início', (b: any) => (b.segments[0].end_ms = 0)],
  ])('validação: %s → 400', async (_nome, mexer) => {
    const id = await audioPronto()
    const b = corpo()
    mexer(b)
    const r = await salvar(id, b)
    expect(r.statusCode).toBe(400)
    expect((await transcricao(id)).revision).toBe(1)
  })

  it('validação de schema: texto acima de 5.000, nome acima de 80, sem trechos → 400', async () => {
    const id = await audioPronto()
    const longo = corpo()
    longo.segments[0]!.text = 'a'.repeat(5001)
    expect((await salvar(id, longo)).statusCode).toBe(400)
    expect((await salvar(id, corpo({ speakers: [{ key: 'S1', display_name: 'n'.repeat(81) }] }))).statusCode).toBe(400)
    expect((await salvar(id, corpo({ segments: [] }))).statusCode).toBe(400)
  })

  it('texto vazio com inaudível é aceito', async () => {
    const id = await audioPronto()
    const b = corpo()
    b.segments[0] = { ...b.segments[0]!, text: '', inaudible: true }
    expect((await salvar(id, b)).statusCode).toBe(200)
  })

  it('complete_review → revisado, review_completed_at, evento e reindex na fila', async () => {
    const id = await audioPronto()
    const r = await salvar(id, corpo({ complete_review: true }))
    expect(r.json().data).toEqual({ revision: 2, status: 'revisado', reindex_queued: true })
    const a = (await AudioEvidence.findByPk(id))!
    expect(a.status).toBe('revisado')
    expect(a.review_completed_at).not.toBeNull()
    expect(a.reviewed_by).toBe(atores.userA.id)
    expect(await AudioEvidenceEvent.count({ where: { audio_id: id, event: 'review_completed' } })).toBe(1)
    expect(await AudioJob.count({ where: { audio_id: id, kind: 'reindex', status: 'queued' } })).toBe(1)
  })

  it('editar depois de revisado: atualiza last_reviewed_at e não duplica o reindex pendente', async () => {
    const id = await audioPronto()
    await salvar(id, corpo({ complete_review: true }))
    const primeira = (await AudioEvidence.findByPk(id))!
    await new Promise((r) => setTimeout(r, 5))
    const r = await salvar(id, corpo({ base_revision: 2 }))
    expect(r.json().data).toMatchObject({ status: 'revisado', reindex_queued: true })
    const depois = (await AudioEvidence.findByPk(id))!
    expect(depois.last_reviewed_at!.getTime()).toBeGreaterThan(primeira.last_reviewed_at!.getTime())
    expect(depois.review_completed_at!.getTime()).toBe(primeira.review_completed_at!.getTime())
    expect(await AudioJob.count({ where: { audio_id: id, kind: 'reindex', status: 'queued' } })).toBe(1)
  })

  it('status que não permite revisão (na fila, transcrevendo, falhou) → 409', async () => {
    const id = await audioPronto()
    for (const status of ['na_fila', 'transcrevendo', 'falhou', 'sem_fala'] as const) {
      await AudioEvidence.update({ status }, { where: { id } })
      const r = await salvar(id, corpo())
      expect(r.statusCode).toBe(409)
      expect(r.json().error.code).toBe('AUDIO_INVALID_STATE')
    }
  })
})

describe('POST /:id/retry em áudio revisado (T048, FR-019)', () => {
  async function revisado() {
    const id = await audioPronto()
    await salvar(id, corpo({ complete_review: true, speakers: [{ key: 'S1', display_name: 'Advogada' }, { key: 'S2', display_name: null }] }))
    await AudioJob.update({ status: 'done' }, { where: { audio_id: id } })
    return id
  }
  const retry = (id: string, payload: object) => app.inject({ method: 'POST', url: `${BASE}/${id}/retry`, headers: atores.userA.auth, payload })

  it('sem replace_revised → 409 CONFIRM_REPLACE_REVISED e nada muda', async () => {
    const id = await revisado()
    const r = await retry(id, {})
    expect(r.statusCode).toBe(409)
    expect(r.json().error.code).toBe('CONFIRM_REPLACE_REVISED')
    expect(await AudioJob.count({ where: { audio_id: id, kind: 'transcription', status: 'queued' } })).toBe(0)
  })

  it('replace_revised=false: continua revisado e a revisão fica intacta', async () => {
    const id = await revisado()
    const r = await retry(id, { replace_revised: false })
    expect(r.statusCode).toBe(202)
    expect(r.json().data.status).toBe('revisado')
    expect(await AudioJob.count({ where: { audio_id: id, kind: 'transcription', status: 'queued' } })).toBe(1)
    const rev = (await AudioTranscriptRepository.find(id, 'revised'))!
    expect(rev.revision).toBe(2)
  })

  it('replace_revised=true: volta para a fila (a revisão será substituída pelo job)', async () => {
    const id = await revisado()
    const r = await retry(id, { replace_revised: true })
    expect(r.statusCode).toBe(202)
    expect(r.json().data.status).toBe('na_fila')
    expect(await AudioEvidenceEvent.findOne({ where: { audio_id: id, event: 'transcription_retried' } })).toMatchObject({
      meta: { replace_revised: true },
    })
  })
})
