import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import profileRoutes from '../src/routes/profileRoutes.js'
import Profile from '../src/models/profile.js'

describe('Preferência "não perguntar novamente" (spec 001)', () => {
  let app: FastifyInstance
  let a: Actors

  beforeAll(async () => {
    await sequelize.sync({ force: true })
    app = await buildTestApp(profileRoutes, '/api/profile')
    a = await createActors(app)
  })

  afterAll(async () => {
    await app.close()
    await sequelize.close()
  })

  const me = async () => {
    const res = await app.inject({ method: 'GET', url: '/api/profile/me', headers: a.userA.auth })
    const corpo = res.json()
    return corpo.data ?? corpo
  }

  it('GET /me começa com docx_skip_confirmation=false', async () => {
    expect((await me()).docx_skip_confirmation).toBe(false)
  })

  it('PATCH liga e desliga, e só altera o próprio usuário', async () => {
    const on = await app.inject({
      method: 'PATCH',
      url: '/api/profile/me/document-preferences',
      headers: a.userA.auth,
      payload: { skip_confirmation: true },
    })
    expect(on.statusCode).toBe(200)
    expect(on.json().data).toEqual({ skip_confirmation: true })
    expect((await me()).docx_skip_confirmation).toBe(true)

    const b = await app.inject({ method: 'GET', url: '/api/profile/me', headers: a.userB.auth })
    expect((b.json().data ?? b.json()).docx_skip_confirmation).toBe(false)

    await app.inject({ method: 'PATCH', url: '/api/profile/me/document-preferences', headers: a.userA.auth, payload: { skip_confirmation: false } })
    expect((await me()).docx_skip_confirmation).toBe(false)
  })

  it('GET /me devolve a foto de perfil (avatar_url) — a página Meu Perfil depende dela', async () => {
    expect((await me()).avatar_url ?? null).toBeNull()
    await Profile.update({ avatar_url: '/api/profile/avatar/foto.jpg' } as any, { where: { id: a.userA.id } })
    expect((await me()).avatar_url).toBe('/api/profile/avatar/foto.jpg')
  })

  it('valida o corpo e exige token', async () => {
    expect((await app.inject({ method: 'PATCH', url: '/api/profile/me/document-preferences', headers: a.userA.auth, payload: {} })).statusCode).toBe(400)
    expect((await app.inject({ method: 'PATCH', url: '/api/profile/me/document-preferences', payload: { skip_confirmation: true } })).statusCode).toBe(401)
  })
})
