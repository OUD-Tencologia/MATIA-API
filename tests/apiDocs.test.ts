/**
 * Spec 005 — US4: a documentação interativa (/docs e /docs/json) só existe com API_DOCS_ENABLED=true
 * (contracts/api.md A.5, data-model.md §Configuração nova `API_DOCS_ENABLED`).
 */
import { afterEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { registerApiDocs, registerApiDocsUi } from '../src/plugins/apiDocs.js'
import healthRoutes from '../src/routes/healthRoutes.js'

let app: FastifyInstance | undefined

async function montar(enabled: boolean) {
  app = Fastify()
  await registerApiDocs(app)
  await app.register(healthRoutes, { prefix: '/api' })
  await registerApiDocsUi(app, enabled)
  await app.ready()
  return app
}

afterEach(async () => {
  await app?.close()
  app = undefined
})

describe('documentação da API', () => {
  it('desligada: /docs e /docs/json → 404', async () => {
    const f = await montar(false)
    expect((await f.inject({ method: 'GET', url: '/docs' })).statusCode).toBe(404)
    expect((await f.inject({ method: 'GET', url: '/docs/json' })).statusCode).toBe(404)
    expect((await f.inject({ method: 'GET', url: '/api/health' })).statusCode).not.toBe(404)
  })

  it('ligada: /docs/json traz as rotas', async () => {
    const f = await montar(true)
    const json = await f.inject({ method: 'GET', url: '/docs/json' })
    expect(json.statusCode).toBe(200)
    expect(Object.keys(json.json().paths)).toContain('/api/health')
    expect((await f.inject({ method: 'GET', url: '/docs' })).statusCode).toBeLessThan(400)
  })
})
