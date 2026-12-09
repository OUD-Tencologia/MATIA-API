/**
 * Spec 005 — US4: os cabeçalhos de segurança do helmet valem em toda a API (contracts/api.md A.4). Antes o
 * plugin ficava encapsulado (sem fastify-plugin) e nenhuma rota recebia os cabeçalhos.
 */
import { Readable } from 'node:stream'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', () => ({
  MinioService: {
    lerObjeto: vi.fn(async () => ({ stream: Readable.from([Buffer.from('img')]), contentType: 'image/png', size: 3 })),
  },
}))

import Fastify, { type FastifyInstance } from 'fastify'
import fastifyJwt from '@fastify/jwt'
import { helmetPlugin } from '../src/plugins/helmet.js'
import healthRoutes from '../src/routes/healthRoutes.js'
import profileRoutes from '../src/routes/profileRoutes.js'

let app: FastifyInstance
const UUID = '0f0e0d0c-0b0a-4908-8706-050403020100'

beforeAll(async () => {
  app = Fastify()
  await app.register(fastifyJwt, { secret: 'headers-test' })
  app.decorate('authenticate', async () => undefined)
  await app.register(helmetPlugin)
  // Rotas em plugins próprios (como no server.ts): o helmet precisa valer fora do próprio escopo
  await app.register(healthRoutes, { prefix: '/api' })
  await app.register(profileRoutes, { prefix: '/api/profile' })
  await app.ready()
})

afterAll(async () => {
  await app.close()
})

describe('cabeçalhos de segurança da API', () => {
  it('GET /api/health traz os cabeçalhos de A.4', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' })
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['referrer-policy']).toBe('no-referrer')
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000')
    expect(res.headers['content-security-policy']).toContain("default-src 'self'")
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin')
    expect(res.headers['cross-origin-resource-policy']).toBe('same-origin')
  })

  it('a foto de perfil continua com Cross-Origin-Resource-Policy: cross-origin', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/profile/avatar/${UUID}/${UUID}.png` })
    expect(res.statusCode).toBe(200)
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
  })
})
