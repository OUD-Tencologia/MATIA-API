/** Spec 007, T023 — pipeline de envio: tipo pelo conteúdo, limites, hash e limpeza do armazenamento. */
import { createHash } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import { minioStore } from './helpers/minioMock.js'
import { aceitarTermo, buildAudioApp, enviar, novaConversa } from './helpers/audioApp.js'
import { mp3Corrompido, pngDisfarcado, wav } from './helpers/audioFiles.js'
import AudioEvidence from '../src/models/AudioEvidence.js'

let app: FastifyInstance
let atores: Actors
let conversa: string

const objetosDeAudio = () => [...minioStore.keys()].filter((k) => k.includes('/audios/'))

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildAudioApp()
  atores = await createActors(app)
  await aceitarTermo(atores.userA.id)
  conversa = await novaConversa(atores.userA.id, atores.userA.companyId)
})
afterAll(async () => {
  await app.close()
  await sequelize.close()
})
afterEach(async () => {
  delete process.env['AUDIO_MAX_BYTES']
  delete process.env['AUDIO_MAX_DURATION_SECONDS']
  await AudioEvidence.destroy({ where: {} })
  minioStore.clear()
})

describe('pipeline de envio de áudio', () => {
  it('guarda o original intacto com SHA-256 dos bytes enviados e a duração', async () => {
    const arquivo = wav(3)
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: arquivo })
    expect(r.statusCode).toBe(201)
    const d = r.json().data
    expect(d.sha256).toBe(createHash('sha256').update(arquivo).digest('hex'))
    expect(d.size_bytes).toBe(arquivo.length)
    expect(d.duration_ms).toBe(3000)
    expect(d.mime_type).toBe('audio/wav')
    const [chave] = objetosDeAudio()
    expect(chave).toBe(`users/${atores.userA.id}/audios/${d.id}/original.wav`)
    expect(Buffer.compare(minioStore.get(chave!)!.buffer, arquivo)).toBe(0)
  })

  it('o nome do objeto nunca usa o nome enviado', async () => {
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: wav(1), filename: '../../etc/passwd.wav' })
    expect(r.statusCode).toBe(201)
    expect(r.json().data.original_name).toBe('passwd.wav')
    expect(objetosDeAudio()[0]).toMatch(/\/original\.wav$/)
  })

  it('conteúdo de outro tipo (PNG com nome de áudio) → 415 e nada guardado', async () => {
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: pngDisfarcado(), filename: 'audio.mp3', contentType: 'audio/mpeg' })
    expect(r.statusCode).toBe(415)
    expect(objetosDeAudio()).toHaveLength(0)
  })

  it('tipo declarado diferente do conteúdo → 415', async () => {
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: wav(1), contentType: 'audio/mpeg' })
    expect(r.statusCode).toBe(415)
  })

  it('acima de AUDIO_MAX_BYTES → 413 e o objeto é removido', async () => {
    process.env['AUDIO_MAX_BYTES'] = '20000'
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: wav(5) })
    expect(r.statusCode).toBe(413)
    expect(objetosDeAudio()).toHaveLength(0)
    expect(await AudioEvidence.count()).toBe(0)
  })

  it('acima de AUDIO_MAX_DURATION_SECONDS → 422 AUDIO_TOO_LONG e o objeto é removido', async () => {
    process.env['AUDIO_MAX_DURATION_SECONDS'] = '2'
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: wav(3) })
    expect(r.statusCode).toBe(422)
    expect(r.json().error.code).toBe('AUDIO_TOO_LONG')
    expect(objetosDeAudio()).toHaveLength(0)
  })

  it('duração ilegível (arquivo corrompido) → 415 e o objeto é removido', async () => {
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: mp3Corrompido(), filename: 'a.mp3', contentType: 'audio/mpeg' })
    expect(r.statusCode).toBe(415)
    expect(objetosDeAudio()).toHaveLength(0)
  })

  it('arquivo vazio → 400', async () => {
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: Buffer.alloc(0) })
    expect(r.statusCode).toBe(400)
  })
})
