/** Spec 007, T025 — rotas /api/audio-evidence (US1). As partes das outras histórias vêm nos blocos seguintes. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import { minioStore } from './helpers/minioMock.js'
import { BASE, aceitarTermo, buildAudioApp, enviar, novaConversa } from './helpers/audioApp.js'
import { criarTranscricao } from './helpers/audioFixtures.js'
import { wav } from './helpers/audioFiles.js'
import AudioEvidence from '../src/models/AudioEvidence.js'
import AudioJob from '../src/models/AudioJob.js'
import AudioEvidenceEvent from '../src/models/AudioEvidenceEvent.js'
import Conversation from '../src/models/conversation.js'

let app: FastifyInstance
let atores: Actors
let conversa: string
let seed = 1

const novoWav = (s = 1) => wav(s, 8000, seed++)

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildAudioApp()
  atores = await createActors(app)
  for (const a of [atores.userA, atores.userB, atores.suspended]) await aceitarTermo(a.id)
  conversa = await novaConversa(atores.userA.id, atores.userA.companyId, 'Caso Silva')
})
afterAll(async () => {
  await app.close()
  await sequelize.close()
})
beforeEach(() => minioStore.clear())

describe('POST / (envio)', () => {
  it('conversa própria → 201 na_fila, job de transcrição e evento uploaded', async () => {
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: novoWav() })
    expect(r.statusCode).toBe(201)
    const d = r.json().data
    expect(d.status).toBe('na_fila')
    expect(d.status_label).toBeTruthy()
    expect(d.conversation_id).toBe(conversa)
    expect(d.uploaded_by.id).toBe(atores.userA.id)
    expect(await AudioJob.count({ where: { audio_id: d.id, kind: 'transcription', status: 'queued' } })).toBe(1)
    const ev = await AudioEvidenceEvent.findOne({ where: { audio_id: d.id, event: 'uploaded' } })
    expect(ev!.meta).toMatchObject({ sha256: d.sha256 })
  })

  it('conversa de outro usuário → 404 e nada guardado', async () => {
    const alheia = await novaConversa(atores.userB.id, atores.userB.companyId)
    const r = await enviar(app, atores.userA.auth, alheia, { buffer: novoWav() })
    expect(r.statusCode).toBe(404)
    expect([...minioStore.keys()].filter((k) => k.includes('/audios/'))).toHaveLength(0)
  })

  it('mesmo arquivo na mesma conversa → 409 AUDIO_DUPLICATE; com keep_copy → 201', async () => {
    const arquivo = novoWav()
    const r1 = await enviar(app, atores.userA.auth, conversa, { buffer: arquivo })
    const r2 = await enviar(app, atores.userA.auth, conversa, { buffer: arquivo })
    expect(r2.statusCode).toBe(409)
    expect(r2.json().error.code).toBe('AUDIO_DUPLICATE')
    expect(r2.json().error.details.existing_audio_id).toBe(r1.json().data.id)
    expect([...minioStore.keys()].filter((k) => k.includes('/audios/'))).toHaveLength(1)

    const r3 = await enviar(app, atores.userA.auth, conversa, { buffer: arquivo }, '&duplicate_action=keep_copy')
    expect(r3.statusCode).toBe(201)
  })

  it('mesmo arquivo em outra conversa → 201 com identical_to', async () => {
    const arquivo = novoWav()
    const r1 = await enviar(app, atores.userA.auth, conversa, { buffer: arquivo, filename: 'primeiro.wav' })
    const outra = await novaConversa(atores.userA.id, atores.userA.companyId)
    const r2 = await enviar(app, atores.userA.auth, outra, { buffer: arquivo })
    expect(r2.statusCode).toBe(201)
    expect(r2.json().data.identical_to).toEqual({ audio_id: r1.json().data.id, original_name: 'primeiro.wav', conversation_id: conversa })
  })

  it('empresa inativa → 403', async () => {
    const c = await novaConversa(atores.suspended.id, atores.suspended.companyId)
    const r = await enviar(app, atores.suspended.auth, c, { buffer: novoWav() })
    expect(r.statusCode).toBe(403)
  })

  it('sem conversation_id (chat novo) → cria uma conversa do usuário para o áudio', async () => {
    const r = await enviar(app, atores.userA.auth, '', { buffer: novoWav(), filename: 'reuniao.wav' })
    expect(r.statusCode).toBe(201)
    const nova = r.json().data.conversation_id as string
    expect(nova).not.toBe(conversa)
    const c = await Conversation.findByPk(nova)
    expect(c!.get('user_id')).toBe(atores.userA.id)
    expect(c!.get('title')).toBe('Áudio: reuniao.wav')
  })

  it('sem multipart → 400', async () => {
    const r = await app.inject({ method: 'POST', url: `${BASE}/`, headers: atores.userA.auth })
    expect(r.statusCode).toBe(400)
  })
})

describe('leitura', () => {
  let audioId: string
  let outraConversa: string

  beforeAll(async () => {
    await AudioEvidence.destroy({ where: {} })
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: novoWav(), filename: 'reuniao-cliente.wav' })
    audioId = r.json().data.id
    outraConversa = await novaConversa(atores.userA.id, atores.userA.companyId, 'Outro caso')
    const r2 = await enviar(app, atores.userA.auth, outraConversa, { buffer: novoWav(), filename: 'ligacao-banco.wav' })
    await AudioEvidence.update({ status: 'pronto_para_revisao' }, { where: { id: r2.json().data.id } })
  })

  it('GET / lista só os do usuário, com título da conversa, mais recentes primeiro', async () => {
    const r = await app.inject({ method: 'GET', url: `${BASE}/`, headers: atores.userA.auth })
    expect(r.statusCode).toBe(200)
    const itens = r.json().data
    expect(itens).toHaveLength(2)
    expect(itens[0].original_name).toBe('ligacao-banco.wav')
    expect(itens[1].conversation_title).toBe('Caso Silva')
    const b = await app.inject({ method: 'GET', url: `${BASE}/`, headers: atores.userB.auth })
    expect(b.json().data).toHaveLength(0)
  })

  it('filtros status=pending, conversation_id, q e paginação', async () => {
    const pend = await app.inject({ method: 'GET', url: `${BASE}/?status=pending`, headers: atores.userA.auth })
    expect(pend.json().data.map((i: any) => i.id)).toEqual([audioId])
    const porConversa = await app.inject({ method: 'GET', url: `${BASE}/?conversation_id=${outraConversa}`, headers: atores.userA.auth })
    expect(porConversa.json().data).toHaveLength(1)
    const busca = await app.inject({ method: 'GET', url: `${BASE}/?q=reuniao`, headers: atores.userA.auth })
    expect(busca.json().data.map((i: any) => i.id)).toEqual([audioId])
    const pagina = await app.inject({ method: 'GET', url: `${BASE}/?per_page=1&page=2`, headers: atores.userA.auth })
    expect(pagina.json().data).toHaveLength(1)
    expect(pagina.json().data[0].id).toBe(audioId)
  })

  it('GET /:id traz integridade, status e falantes', async () => {
    const r = await app.inject({ method: 'GET', url: `${BASE}/${audioId}`, headers: atores.userA.auth })
    expect(r.statusCode).toBe(200)
    expect(r.json().data).toMatchObject({ id: audioId, status: 'na_fila', speakers: [], analyses: [] })
    expect(r.json().data.sha256).toHaveLength(64)
  })

  it('GET /:id/transcript → 409 antes da transcrição; depois traz a revisada com minutagem', async () => {
    const antes = await app.inject({ method: 'GET', url: `${BASE}/${audioId}/transcript`, headers: atores.userA.auth })
    expect(antes.statusCode).toBe(409)
    expect(antes.json().error.code).toBe('AUDIO_NOT_TRANSCRIBED')

    await criarTranscricao(audioId, [
      { start_ms: 0, speaker_key: 'S1', text: 'Alô?' },
      { start_ms: 192_000, speaker_key: 'S2', text: 'Eu paguei.' },
      { start_ms: 200_000, speaker_key: 'S2', text: '', inaudible: true },
    ])
    const r = await app.inject({ method: 'GET', url: `${BASE}/${audioId}/transcript`, headers: atores.userA.auth })
    expect(r.statusCode).toBe(200)
    const t = r.json().data
    expect(t.version).toBe('revised')
    expect(t.segments[1]).toMatchObject({ label: '00:03:12', speaker_key: 'S2', text: 'Eu paguei.' })
    expect(t.segments[2].inaudible).toBe(true)
    expect(t.speakers.map((s: any) => s.auto_label)).toEqual(['Falante 1', 'Falante 2'])
    const auto = await app.inject({ method: 'GET', url: `${BASE}/${audioId}/transcript?version=automatic`, headers: atores.userA.auth })
    expect(auto.json().data.version).toBe('automatic')
  })

  it('POST /:id/retry a partir de falhou → 202 na_fila, job e evento', async () => {
    await AudioEvidence.update({ status: 'falhou', failure_reason: 'quota', failure_message: 'x' }, { where: { id: audioId } })
    await AudioJob.update({ status: 'failed' }, { where: { audio_id: audioId } })
    const r = await app.inject({ method: 'POST', url: `${BASE}/${audioId}/retry`, headers: atores.userA.auth, payload: {} })
    expect(r.statusCode).toBe(202)
    expect(r.json().data).toMatchObject({ status: 'na_fila', failure_reason: null })
    expect(await AudioJob.count({ where: { audio_id: audioId, status: 'queued' } })).toBe(1)
    expect(await AudioEvidenceEvent.count({ where: { audio_id: audioId, event: 'transcription_retried' } })).toBe(1)
  })

  it('POST /:id/retry com a transcrição em andamento → 409', async () => {
    const r = await app.inject({ method: 'POST', url: `${BASE}/${audioId}/retry`, headers: atores.userA.auth, payload: {} })
    expect(r.statusCode).toBe(409)
  })

  it('GET /:id/original-url → URL temporária e evento original_downloaded', async () => {
    const r = await app.inject({ method: 'GET', url: `${BASE}/${audioId}/original-url`, headers: atores.userA.auth })
    expect(r.statusCode).toBe(200)
    expect(r.json().data.url).toContain(`/audios/${audioId}/original.wav`)
    expect(r.json().data.sha256).toHaveLength(64)
    expect(await AudioEvidenceEvent.count({ where: { audio_id: audioId, event: 'original_downloaded' } })).toBe(1)
  })
})

describe('conversa de origem (T033 / R12)', () => {
  it('o histórico da conversa traz os áudios dela (chips), só do dono', async () => {
    const { ConversationService } = await import('../src/services/ConversationService.js')
    const c = await novaConversa(atores.userA.id, atores.userA.companyId)
    const r = await enviar(app, atores.userA.auth, c, { buffer: novoWav(), filename: 'chip.wav' })
    const h: any = await ConversationService.getMessages(c, atores.userA.id, 1, 50)
    expect(h.audio_evidences.map((a: any) => [a.id, a.original_name, a.status])).toEqual([[r.json().data.id, 'chip.wav', 'na_fila']])
  })

  it('excluir a conversa exclui os áudios dela (arquivos, jobs) e mantém o evento deleted', async () => {
    const { ConversationService } = await import('../src/services/ConversationService.js')
    const c = await novaConversa(atores.userA.id, atores.userA.companyId)
    const r = await enviar(app, atores.userA.auth, c, { buffer: novoWav() })
    const id = r.json().data.id
    await ConversationService.delete(c)
    expect(await AudioEvidence.count({ where: { id } })).toBe(0)
    expect(await AudioJob.count({ where: { audio_id: id } })).toBe(0)
    expect([...minioStore.keys()].some((k) => k.includes(id))).toBe(false)
    expect(await AudioEvidenceEvent.count({ where: { audio_id: id, event: 'deleted' } })).toBe(1)
  })
})

describe('DELETE /:id', () => {
  it('exclui o áudio, as transcrições e o arquivo → 204; depois 404', async () => {
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: novoWav() })
    const id = r.json().data.id
    await criarTranscricao(id, [{ start_ms: 0, text: 'oi' }])
    const d = await app.inject({ method: 'DELETE', url: `${BASE}/${id}`, headers: atores.userA.auth })
    expect(d.statusCode).toBe(204)
    expect([...minioStore.keys()].some((k) => k.includes(id))).toBe(false)
    const g = await app.inject({ method: 'GET', url: `${BASE}/${id}`, headers: atores.userA.auth })
    expect(g.statusCode).toBe(404)
  })
})

describe('integridade do original (US2, T039)', () => {
  it('o detalhe traz hash, tamanho, duração, data de envio e quem enviou', async () => {
    const arquivo = novoWav(2)
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: arquivo, filename: 'prova.wav' })
    const d = (await app.inject({ method: 'GET', url: `${BASE}/${r.json().data.id}`, headers: atores.userA.auth })).json().data
    const { createHash } = await import('node:crypto')
    expect(d).toMatchObject({
      sha256: createHash('sha256').update(arquivo).digest('hex'),
      size_bytes: arquivo.length,
      duration_ms: 2000,
      original_name: 'prova.wav',
      uploaded_by: { id: atores.userA.id, name: expect.any(String) },
    })
    expect(Date.parse(d.created_at)).not.toBeNaN()
  })

  it('a URL do original baixa com o nome enviado; nenhuma rota altera storage_key nem sha256', async () => {
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: novoWav(), filename: 'original.wav' })
    const id = r.json().data.id
    const antes = (await AudioEvidence.findByPk(id))!
    const { MinioService } = await import('../src/services/Minioservice.js')
    await app.inject({ method: 'GET', url: `${BASE}/${id}/original-url`, headers: atores.userA.auth })
    expect(MinioService.getPresignedUrl).toHaveBeenLastCalledWith(antes.storage_key, 900, 'original.wav')

    await AudioEvidence.update({ status: 'falhou' }, { where: { id } })
    await AudioJob.update({ status: 'failed' }, { where: { audio_id: id } })
    await app.inject({ method: 'POST', url: `${BASE}/${id}/retry`, headers: atores.userA.auth, payload: {} })
    const depois = (await AudioEvidence.findByPk(id))!
    expect(depois.storage_key).toBe(antes.storage_key)
    expect(depois.sha256).toBe(antes.sha256)
  })
})
