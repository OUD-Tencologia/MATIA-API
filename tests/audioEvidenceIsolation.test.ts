/**
 * Spec 007, T026 — isolamento (SC-007, clarificação 1): o áudio é só de quem enviou.
 * Para CADA rota com :id, outro usuário da mesma empresa, o ADMIN da empresa, o SUPER-ADMIN e
 * um usuário de outra empresa recebem 404, sem efeito colateral. Rotas novas entram em ROTAS.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import { BASE, aceitarTermo, buildAudioApp, enviar, novaConversa } from './helpers/audioApp.js'
import { criarAtor, criarTranscricao } from './helpers/audioFixtures.js'
import { wav } from './helpers/audioFiles.js'
import AudioEvidence from '../src/models/AudioEvidence.js'
import AudioAnalysis from '../src/models/AudioAnalysis.js'

type Metodo = 'GET' | 'POST' | 'PUT' | 'DELETE'
interface Rota {
  metodo: Metodo
  url: (audioId: string, analysisId: string) => string
  payload?: object
}

/** Toda rota com :id de /api/audio-evidence. */
const ROTAS: Rota[] = [
  { metodo: 'GET', url: (id) => `${BASE}/${id}` },
  { metodo: 'GET', url: (id) => `${BASE}/${id}/transcript` },
  { metodo: 'GET', url: (id) => `${BASE}/${id}/transcript?version=automatic` },
  { metodo: 'GET', url: (id) => `${BASE}/${id}/original-url` },
  { metodo: 'POST', url: (id) => `${BASE}/${id}/retry`, payload: { replace_revised: true } },
  {
    metodo: 'PUT',
    url: (id) => `${BASE}/${id}/transcript`,
    payload: { base_revision: 1, complete_review: true, speakers: [], segments: [{ start_ms: 0, end_ms: null, speaker_key: 'S1', text: 'x', inaudible: false }] },
  },
  { metodo: 'POST', url: (id) => `${BASE}/${id}/analyses`, payload: { objective: 'teste' } },
  { metodo: 'GET', url: (id) => `${BASE}/${id}/analyses` },
  { metodo: 'GET', url: (id, a) => `${BASE}/${id}/analyses/${a}` },
  { metodo: 'DELETE', url: (id, a) => `${BASE}/${id}/analyses/${a}` },
  { metodo: 'POST', url: (id) => `${BASE}/${id}/degravacao`, payload: {} },
  { metodo: 'DELETE', url: (id) => `${BASE}/${id}` },
]

let app: FastifyInstance
let atores: Actors
let audioId: string
let analysisId: string
const estranhos: Record<string, { auth: Record<string, string> }> = {}

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildAudioApp()
  atores = await createActors(app)
  await aceitarTermo(atores.userA.id)
  const conversa = await novaConversa(atores.userA.id, atores.userA.companyId)
  const r = await enviar(app, atores.userA.auth, conversa, { buffer: wav(1) })
  audioId = r.json().data.id
  await criarTranscricao(audioId, [{ start_ms: 0, text: 'Olá' }])
  await AudioEvidence.update({ status: 'revisado', review_completed_at: new Date() }, { where: { id: audioId } })
  const an = await AudioAnalysis.create({ audio_id: audioId, objective: null, status: 'pronta', based_on_revision: 1 })
  analysisId = an.id

  estranhos['colega da mesma empresa'] = await criarAtor(app, 'USER', atores.userA.companyId)
  estranhos['ADMIN da empresa'] = await criarAtor(app, 'ADMIN', atores.userA.companyId)
  estranhos['SUPER-ADMIN'] = atores.superAdmin
  estranhos['usuário de outra empresa'] = atores.userB
  for (const e of Object.values(estranhos)) await aceitarTermo((e as any).id)
})
afterAll(async () => {
  await app.close()
  await sequelize.close()
})

describe('isolamento do áudio de prova', () => {
  for (const rota of ROTAS) {
    for (const quem of ['colega da mesma empresa', 'ADMIN da empresa', 'SUPER-ADMIN', 'usuário de outra empresa']) {
      it(`${rota.metodo} ${rota.url(':id', ':analysisId').replace(BASE, '')} — ${quem} → 404`, async () => {
        const r = await app.inject({ method: rota.metodo, url: rota.url(audioId, analysisId), headers: estranhos[quem]!.auth, payload: rota.payload })
        expect(r.statusCode).toBe(404)
        expect(JSON.stringify(r.json())).not.toContain('ligacao')
      })
    }
  }

  it('id inexistente responde igual ao de outro usuário (não revela existência)', async () => {
    const alheio = await app.inject({ method: 'GET', url: `${BASE}/${audioId}`, headers: atores.userB.auth })
    const inexistente = await app.inject({ method: 'GET', url: `${BASE}/${randomUUID()}`, headers: atores.userB.auth })
    expect(alheio.statusCode).toBe(inexistente.statusCode)
    expect(alheio.json().error.code).toBe(inexistente.json().error.code)
  })

  it('as listas de outros usuários não mostram o áudio', async () => {
    for (const e of Object.values(estranhos)) {
      const r = await app.inject({ method: 'GET', url: `${BASE}/`, headers: e.auth })
      expect(r.json().data).toHaveLength(0)
    }
  })

  it('nada foi alterado pelas tentativas: o áudio e a análise continuam lá', async () => {
    expect(await AudioEvidence.count({ where: { id: audioId, status: 'revisado' } })).toBe(1)
    expect(await AudioAnalysis.count({ where: { id: analysisId } })).toBe(1)
  })
})
