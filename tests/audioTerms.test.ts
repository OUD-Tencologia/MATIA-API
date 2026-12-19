/** Spec 007, T022 — termo de uso do áudio (FR-001a). */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import { minioStore } from './helpers/minioMock.js'
import { BASE, buildAudioApp, enviar, novaConversa } from './helpers/audioApp.js'
import { wav } from './helpers/audioFiles.js'
import AudioEvidence from '../src/models/AudioEvidence.js'
import AudioTermsAcceptance from '../src/models/AudioTermsAcceptance.js'

let app: FastifyInstance
let atores: Actors

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildAudioApp()
  atores = await createActors(app)
})
afterAll(async () => {
  await app.close()
  await sequelize.close()
})

describe('termo de uso do áudio', () => {
  it('GET /terms mostra a versão vigente e que ainda não foi aceito', async () => {
    const r = await app.inject({ method: 'GET', url: `${BASE}/terms`, headers: atores.userA.auth })
    expect(r.statusCode).toBe(200)
    expect(r.json().data).toEqual({ current_version: '2026-12-19', accepted: false, accepted_at: null })
  })

  it('envio sem aceite → 428 TERMS_REQUIRED e nada é guardado', async () => {
    const conversa = await novaConversa(atores.userA.id, atores.userA.companyId)
    const antes = minioStore.size
    const r = await enviar(app, atores.userA.auth, conversa, { buffer: wav(1) })
    expect(r.statusCode).toBe(428)
    expect(r.json().error.code).toBe('TERMS_REQUIRED')
    expect(minioStore.size).toBe(antes)
    expect(await AudioEvidence.count()).toBe(0)
  })

  it('versão diferente da vigente → 409 TERMS_VERSION_MISMATCH', async () => {
    const r = await app.inject({ method: 'POST', url: `${BASE}/terms/accept`, headers: atores.userA.auth, payload: { version: '2020-01-01' } })
    expect(r.statusCode).toBe(409)
    expect(r.json().error.code).toBe('TERMS_VERSION_MISMATCH')
  })

  it('aceite da versão vigente é gravado uma vez (idempotente) com o IP', async () => {
    const r1 = await app.inject({ method: 'POST', url: `${BASE}/terms/accept`, headers: atores.userA.auth, payload: { version: '2026-12-19' } })
    const r2 = await app.inject({ method: 'POST', url: `${BASE}/terms/accept`, headers: atores.userA.auth, payload: { version: '2026-12-19' } })
    expect(r1.statusCode).toBe(200)
    expect(r2.json().data.accepted_at).toBe(r1.json().data.accepted_at)
    const linhas = await AudioTermsAcceptance.findAll({ where: { user_id: atores.userA.id } })
    expect(linhas).toHaveLength(1)
    expect(linhas[0]!.ip).toBeTruthy()

    const g = await app.inject({ method: 'GET', url: `${BASE}/terms`, headers: atores.userA.auth })
    expect(g.json().data.accepted).toBe(true)
  })

  it('o aceite de um usuário não vale para outro', async () => {
    const g = await app.inject({ method: 'GET', url: `${BASE}/terms`, headers: atores.userB.auth })
    expect(g.json().data.accepted).toBe(false)
  })

  it('sem token → 401', async () => {
    const r = await app.inject({ method: 'GET', url: `${BASE}/terms` })
    expect(r.statusCode).toBe(401)
  })
})
