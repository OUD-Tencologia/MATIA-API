/**
 * Spec 005 — US2: usuário inativo não entra, não conclui o 2FA nem renova a sessão; inativar apaga a sessão
 * renovável (contracts/api.md A.2, data-model.md §Perfil `profile.status` e `profile.refresh_token`).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import * as OTPAuth from 'otpauth'
import sequelize from './helpers/registerAllModels.js'
import { buildAuthApp, readProfile, refreshCookie, setProfile } from './helpers/authApp.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import loginRoutes from '../src/routes/loginRoutes.js'
import profileRoutes from '../src/routes/profileRoutes.js'

const SENHA = 'senha12345'

let app: FastifyInstance
let a: Actors
let emailA: string
let emailB: string

const login = (email: string, profile_password = SENHA) =>
  app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, profile_password } })

const erro = (res: { json: () => any }) => {
  const { code, message, statusCode } = res.json().error ?? {}
  return { code, message, statusCode }
}

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildAuthApp([
    [loginRoutes, '/api/auth'],
    [profileRoutes, '/api/profile'],
  ])
  a = await createActors(app)
  emailA = (await readProfile(a.userA.id)).email
  emailB = (await readProfile(a.userB.id)).email
})

afterAll(async () => {
  await app.close()
})

describe('usuário inativo', () => {
  it('no login recebe a mesma resposta de senha errada', async () => {
    await setProfile(a.userA.id, { status: 'inativo' })
    const inativo = await login(emailA)
    const senhaErrada = await login(emailB, 'senha-errada')
    expect(inativo.statusCode).toBe(401)
    expect(erro(inativo)).toEqual(erro(senhaErrada))
    await setProfile(a.userA.id, { status: 'ativo' })
  })

  it('com 2FA: é recusado já na primeira etapa e também na segunda', async () => {
    const secret = new OTPAuth.Secret({ size: 20 }).base32
    await setProfile(a.userA.id, { two_factor_secret: secret, two_factor_enabled: true })
    const ativo = await login(emailA)
    expect(ativo.json().requires_2fa).toBe(true)
    const pre = ativo.json().preAuthToken

    await setProfile(a.userA.id, { status: 'inativo' })
    expect((await login(emailA)).statusCode).toBe(401)
    const codigo = new OTPAuth.TOTP({ algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secret) }).generate()
    const segunda = await app.inject({ method: 'POST', url: '/api/auth/login-2fa', payload: { preAuthToken: pre, token2fa: codigo } })
    expect(segunda.statusCode).toBe(401)

    await setProfile(a.userA.id, { status: 'ativo', two_factor_enabled: false, two_factor_secret: null })
  })

  it('não renova a sessão (401)', async () => {
    const entrada = await login(emailA)
    expect(entrada.statusCode).toBe(200)
    const cookie = refreshCookie(entrada)!
    await setProfile(a.userA.id, { status: 'inativo' })
    const renovacao = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { refreshToken: cookie } })
    expect(renovacao.statusCode).toBe(401)
    await setProfile(a.userA.id, { status: 'ativo' })
  })

  it('inativar pelo administrador apaga a sessão renovável; reativar permite entrar', async () => {
    const entrada = await login(emailA)
    const cookie = refreshCookie(entrada)!
    expect((await readProfile(a.userA.id)).refresh_token).toBe(cookie)

    const admin = { authorization: `Bearer ${app.jwt.sign({ id: a.userB.id, empresa_id: a.userA.companyId, role: 'ADMIN' })}` }
    const inativar = await app.inject({ method: 'PUT', url: `/api/profile/${a.userA.id}`, headers: admin, payload: { status: 'inativo' } })
    expect(inativar.statusCode).toBe(200)
    expect((await readProfile(a.userA.id)).refresh_token).toBeNull()
    expect((await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { refreshToken: cookie } })).statusCode).toBe(401)

    const reativar = await app.inject({ method: 'PUT', url: `/api/profile/${a.userA.id}`, headers: admin, payload: { status: 'ativo' } })
    expect(reativar.statusCode).toBe(200)
    expect((await login(emailA)).statusCode).toBe(200)
  })
})
