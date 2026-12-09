/**
 * Spec 005 — US2: o token da primeira etapa do 2FA não vale como token de acesso em nenhuma rota, e o
 * token de acesso não vale na segunda etapa (contracts/api.md A.2/A.3, data-model.md §Tokens).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import jwt from 'jsonwebtoken'
import * as OTPAuth from 'otpauth'
import sequelize from './helpers/registerAllModels.js'
import { buildAuthApp, readProfile, setProfile } from './helpers/authApp.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import loginRoutes from '../src/routes/loginRoutes.js'
import profileRoutes from '../src/routes/profileRoutes.js'
import conversationRoutes from '../src/routes/conversationRoutes.js'
import llmConfigRoutes from '../src/routes/llmConfigRoutes.js'

const SENHA = 'senha12345'
const SECRET = new OTPAuth.Secret({ size: 20 }).base32

let app: FastifyInstance
let a: Actors
let email: string

const codigo = () =>
  new OTPAuth.TOTP({ algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(SECRET) }).generate()

async function primeiraEtapa(): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, profile_password: SENHA } })
  expect(res.statusCode).toBe(200)
  expect(res.json().requires_2fa).toBe(true)
  return res.json().preAuthToken as string
}

const comToken = (method: 'GET', url: string, token: string) =>
  app.inject({ method, url, headers: { authorization: `Bearer ${token}` } })

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildAuthApp([
    [loginRoutes, '/api/auth'],
    [profileRoutes, '/api/profile'],
    [conversationRoutes, '/api/conversations'],
    [llmConfigRoutes, '/api/llm-config'],
  ])
  a = await createActors(app)
  email = (await readProfile(a.userA.id)).email
  await setProfile(a.userA.id, { two_factor_secret: SECRET, two_factor_enabled: true })
})

afterAll(async () => {
  await app.close()
})

describe('token da primeira etapa do 2FA', () => {
  it('é recusado (401) em rotas só com login, com papel e de super administrador', async () => {
    const pre = await primeiraEtapa()
    for (const url of ['/api/profile/me', '/api/conversations/me', `/api/profile/${a.userB.id}`, '/api/llm-config']) {
      const res = await comToken('GET', url, pre)
      expect(res.statusCode, url).toBe(401)
    }
  })

  it('no formato antigo ({ id, isPreAuth } assinado com JWT_SECRET) também é recusado', async () => {
    const antigo = jwt.sign({ id: a.userA.id, isPreAuth: true }, process.env['JWT_SECRET']!, { expiresIn: '5m' })
    expect((await comToken('GET', '/api/profile/me', antigo)).statusCode).toBe(401)
    expect((await comToken('GET', '/api/conversations/me', antigo)).statusCode).toBe(401)
  })

  it('com o código certo, a segunda etapa entrega um token de acesso que funciona', async () => {
    const pre = await primeiraEtapa()
    const res = await app.inject({ method: 'POST', url: '/api/auth/login-2fa', payload: { preAuthToken: pre, token2fa: codigo() } })
    expect(res.statusCode).toBe(200)
    expect((await comToken('GET', '/api/profile/me', res.json().token)).statusCode).toBe(200)
  })
})

describe('token de acesso na segunda etapa', () => {
  it('é recusado (401)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login-2fa',
      payload: { preAuthToken: a.userA.token, token2fa: codigo() },
    })
    expect(res.statusCode).toBe(401)
  })
})
