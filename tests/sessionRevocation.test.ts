/**
 * Spec 005 — US6: trocar a senha gera sessão nova e invalida as outras; redefinir pelo link apaga a sessão
 * renovável; o token de recuperação fica guardado como hash (contracts/api.md A.2, research R9/R10,
 * data-model.md §Perfil `profile.refresh_token` e `profile.password_reset_token`).
 */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/MailService.js', () => ({
  MailService: { sendPasswordResetEmail: vi.fn(async () => undefined) },
}))

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildAuthApp, readProfile, refreshCookie } from './helpers/authApp.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import loginRoutes from '../src/routes/loginRoutes.js'
import { MailService } from '../src/services/MailService.js'

let app: FastifyInstance
let a: Actors
let emailA: string
let senhaAtual = 'senha12345'

const login = async () => {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: emailA, profile_password: senhaAtual } })
  expect(res.statusCode).toBe(200)
  return res
}
const refresh = (cookie: string) => app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { refreshToken: cookie } })

/** Duas sessões: a "antiga" já foi substituída por uma renovação da "atual". */
async function duasSessoes() {
  const primeira = await login()
  const antiga = refreshCookie(primeira)!
  const renovada = await refresh(antiga)
  expect(renovada.statusCode).toBe(200)
  return { token: primeira.json().token as string, atual: refreshCookie(renovada)! }
}

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildAuthApp([[loginRoutes, '/api/auth']])
  a = await createActors(app)
  emailA = (await readProfile(a.userA.id)).email
})

afterAll(async () => {
  await app.close()
})

describe.each([
  ['change-password', '/api/auth/change-password'],
  ['first-access', '/api/auth/first-access'],
])('troca de senha logado (%s)', (_nome, url) => {
  it('devolve token e cookie novos, e a outra sessão deixa de renovar', async () => {
    const outraSessao = await login()
    const cookieDaOutra = refreshCookie(outraSessao)!
    const { token } = await login().then((r) => ({ token: r.json().token as string }))

    const novaSenha = `${senhaAtual}-n`
    const res = await app.inject({
      method: 'POST',
      url,
      headers: { authorization: `Bearer ${token}` },
      payload: { currentPassword: senhaAtual, newPassword: novaSenha },
    })
    expect(res.statusCode, res.body).toBe(200)
    senhaAtual = novaSenha
    expect(typeof res.json().token).toBe('string')
    const cookieNovo = refreshCookie(res)!
    expect(cookieNovo).toBeTruthy()

    expect((await refresh(cookieDaOutra)).statusCode).toBe(401)
    expect((await refresh(cookieNovo)).statusCode).toBe(200)
  })
})

describe('redefinição pelo link', () => {
  it('guarda o token como hash, aceita o token original e encerra as sessões', async () => {
    const { atual } = await duasSessoes()
    expect((await readProfile(a.userA.id)).refresh_token).toBe(atual)

    const pedido = await app.inject({ method: 'POST', url: '/api/auth/forgot-password', payload: { email: emailA } })
    expect(pedido.statusCode).toBe(200)
    const tokenEnviado = vi.mocked(MailService.sendPasswordResetEmail).mock.calls.at(-1)![1] as string
    const gravado = (await readProfile(a.userA.id)).password_reset_token
    expect(gravado).toBe(createHash('sha256').update(tokenEnviado).digest('hex'))
    expect(gravado).not.toBe(tokenEnviado)

    // o hash gravado não serve como token
    expect((await app.inject({ method: 'POST', url: '/api/auth/reset-password', payload: { token: gravado, newPassword: 'outra-senha-1' } })).statusCode).not.toBe(200)

    const reset = await app.inject({ method: 'POST', url: '/api/auth/reset-password', payload: { token: tokenEnviado, newPassword: 'nova-senha-reset' } })
    expect(reset.statusCode, reset.body).toBe(200)
    senhaAtual = 'nova-senha-reset'
    expect((await readProfile(a.userA.id)).refresh_token).toBeNull()
    expect((await refresh(atual)).statusCode).toBe(401)
    await login()
  })

  it('pedido para e-mail sem conta tem a mesma resposta', async () => {
    const com = await app.inject({ method: 'POST', url: '/api/auth/forgot-password', payload: { email: emailA } })
    const sem = await app.inject({ method: 'POST', url: '/api/auth/forgot-password', payload: { email: 'ninguem@teste.com' } })
    expect(sem.statusCode).toBe(com.statusCode)
    expect(sem.json()).toEqual(com.json())
  })
})
