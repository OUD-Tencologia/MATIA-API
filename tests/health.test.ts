import { afterAll, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import healthRoutes from '../src/routes/healthRoutes.js'

describe('GET /api/health', () => {
  const app = Fastify()

  afterAll(async () => {
    await app.close()
    await sequelize.close()
  })

  it('responde ok quando o banco está acessível', async () => {
    await app.register(healthRoutes, { prefix: '/api' })
    const res = await app.inject({ method: 'GET', url: '/api/health' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: 'ok', db: 'ok' })
  })
})
