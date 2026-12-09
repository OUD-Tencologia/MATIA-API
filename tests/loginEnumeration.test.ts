/**
 * Spec 005 — US6: o login não revela se o e-mail existe (contracts/api.md A.2, research R8).
 * E-mail inexistente, senha errada e usuário inativo: mesma resposta e mesma verificação bcrypt.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import bcrypt from 'bcryptjs'
import sequelize from './helpers/registerAllModels.js'
import { buildAuthApp, readProfile, setProfile } from './helpers/authApp.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import loginRoutes from '../src/routes/loginRoutes.js'
import { ErrorCodes } from '../src/errors/errorCodes.js'

let app: FastifyInstance
let a: Actors
let emailA: string
let emailB: string

const login = (email: string, profile_password: string) =>
  app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, profile_password } })

const essencia = (res: { statusCode: number; json: () => any }) => {
  const { code, message, statusCode } = res.json().error ?? {}
  return { status: res.statusCode, code, message, statusCode }
}

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildAuthApp([[loginRoutes, '/api/auth']])
  a = await createActors(app)
  emailA = (await readProfile(a.userA.id)).email
  emailB = (await readProfile(a.userB.id)).email
  await setProfile(a.userB.id, { status: 'inativo' })
})

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(async () => {
  await app.close()
})

describe('login sem enumeração de e-mails', () => {
  it('e-mail inexistente, senha errada e inativo recebem a mesma resposta', async () => {
    const inexistente = essencia(await login('ninguem@teste.com', 'qualquer-coisa'))
    const senhaErrada = essencia(await login(emailA, 'senha-errada'))
    const inativo = essencia(await login(emailB, 'senha12345'))
    expect(inexistente).toEqual({ status: 401, code: ErrorCodes.INVALID_CREDENTIALS, message: 'Email ou senha incorretos', statusCode: 401 })
    expect(senhaErrada).toEqual(inexistente)
    expect(inativo).toEqual(inexistente)
  })

  it('o caminho do e-mail inexistente também faz uma comparação bcrypt', async () => {
    const compare = vi.spyOn(bcrypt, 'compare')
    await login('ninguem@teste.com', 'qualquer-coisa')
    expect(compare).toHaveBeenCalledTimes(1)
  })
})
