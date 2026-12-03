/**
 * Atores para testes de isolamento multi-tenant (constituição, Princípio III):
 *   userA e userB — empresas ativas diferentes; suspended — empresa inativa; superAdmin — sem empresa;
 *   adminA — ADMIN da empresa A; colegaA — outro USER da empresa A.
 * E um app Fastify de teste com JWT e o errorHandler real (para os status 403/404/409/415/422 dos AppError).
 */
import Fastify from 'fastify'
import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import fastifyJwt from '@fastify/jwt'
import multipart from '@fastify/multipart'
import Company from '../../src/models/company.js'
import { errorHandler } from '../../src/middleware/errorHandler.js'
import { createProfile } from './createTestProfile.js'

export interface Actor {
  id: string
  companyId: string | null
  role: 'SUPER-ADMIN' | 'ADMIN' | 'USER'
  token: string
  /** Header pronto para app.inject */
  auth: { authorization: string }
}

export interface Actors {
  userA: Actor
  userB: Actor
  suspended: Actor
  superAdmin: Actor
  adminA: Actor
  colegaA: Actor
}

let seq = 0
const cpfsValidos = ['52998224725', '11144477735', '39053344705', '15350946056', '87748248800', '45317828791', '71428793860', '06252712050']
let cpfSeq = 0

async function criarEmpresa(nome: string, active: boolean): Promise<string> {
  seq++
  const empresa = await Company.create({
    name: nome,
    code: `EMP${Date.now()}${seq}`,
    cnpj: `${String(10_000_000 + seq).padStart(8, '0')}0001${String(seq % 100).padStart(2, '0')}`,
    email: `empresa${seq}-${Date.now()}@teste.com`,
    phone: `1199${String(1_000_000 + seq).slice(-7)}`,
    active,
    data_cadastro: new Date(),
    plano: 'basico',
  } as any)
  return empresa.get('id') as string
}

async function criarUsuario(
  app: FastifyInstance,
  nome: string,
  role: Actor['role'],
  companyId: string | null
): Promise<Actor> {
  seq++
  const cpf = cpfsValidos[cpfSeq++ % cpfsValidos.length]!
  const perfil = await createProfile({
    body: {
      nome,
      email: `${nome.toLowerCase().replace(/\W+/g, '.')}.${seq}.${Date.now()}@teste.com`,
      cpf: `${cpf}`,
      telefone: `1198${String(1_000_000 + seq).slice(-7)}`,
      data_nascimento: '1990-01-01',
      profile_password: 'senha12345',
      role,
      empresa_id: companyId,
    },
  })
  const id = perfil.data.id as string
  const token = app.jwt.sign({ id, empresa_id: companyId, role })
  return { id, companyId, role, token, auth: { authorization: `Bearer ${token}` } }
}

/**
 * Cria os seis atores. O CPF é único na tabela profile: chame uma vez por `sync({ force: true })`.
 */
export async function createActors(app: FastifyInstance): Promise<Actors> {
  const [empresaA, empresaB, empresaSuspensa] = [
    await criarEmpresa('Escritório A', true),
    await criarEmpresa('Escritório B', true),
    await criarEmpresa('Escritório Suspenso', false),
  ]
  return {
    userA: await criarUsuario(app, 'Usuária A', 'USER', empresaA),
    userB: await criarUsuario(app, 'Usuário B', 'USER', empresaB),
    suspended: await criarUsuario(app, 'Usuária Suspensa', 'USER', empresaSuspensa),
    superAdmin: await criarUsuario(app, 'Super Admin', 'SUPER-ADMIN', null),
    adminA: await criarUsuario(app, 'Admin A', 'ADMIN', empresaA),
    colegaA: await criarUsuario(app, 'Colega A', 'USER', empresaA),
  }
}

/** App de teste com JWT, multipart, `authenticate`, `requireSuperAdmin` e o errorHandler real. */
export async function buildTestApp(
  routes: FastifyPluginAsync | FastifyPluginAsync<any>,
  prefix: string
): Promise<FastifyInstance> {
  const app = Fastify()
  await app.register(fastifyJwt, { secret: 'test-secret-key' })
  await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024 } })
  app.setErrorHandler(errorHandler)
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      await request.jwtVerify()
    } catch {
      return reply.code(401).send({ success: false, message: 'Unauthorized' })
    }
  })
  app.decorate('requireSuperAdmin', async (request: FastifyRequest, reply: FastifyReply) => {
    if ((request.user as any)?.role !== 'SUPER-ADMIN') return reply.code(403).send({ success: false, message: 'Forbidden' })
  })
  await app.register(routes as FastifyPluginAsync, { prefix })
  await app.ready()
  return app
}
