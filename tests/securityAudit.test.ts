/**
 * Regressão da auditoria de segurança (2026-12-03) — falhas críticas:
 *  1. escalada de papel por /profile/me
 *  2. gestão de usuários sem checar papel/empresa
 *  3. empresas sem autenticação / sem restrição a SUPER-ADMIN
 *  4. mensagens visíveis entre usuários/empresas
 *  5. documentos visíveis entre usuários/empresas
 *  6. token provisório do 2FA aceito como sessão
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import jwt from 'jsonwebtoken'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import profileRoutes from '../src/routes/profileRoutes.js'
import companyRoutes from '../src/routes/companyRoutes.js'
import messagesRoutes from '../src/routes/messagesRoutes.js'
import documentsRoutes from '../src/routes/documentsRoutes.js'
import Profile from '../src/models/profile.js'
import Conversation from '../src/models/conversation.js'
import Messages from '../src/models/messages.js'
import Documents from '../src/models/documents.js'

let app: FastifyInstance
let a: Actors

const rotas = async (f: FastifyInstance) => {
  await f.register(profileRoutes, { prefix: '/profile' })
  await f.register(companyRoutes, { prefix: '/companies' })
  await f.register(messagesRoutes, { prefix: '/messages' })
  await f.register(documentsRoutes, { prefix: '/documents' })
}

const roleNoBanco = async (id: string) => (await Profile.findByPk(id))!.get('role')

let novoCpf = 0
const cpfs = ['86288366757', '30515667063', '24934582079', '48384736032']
const novoUsuario = (extra: object = {}) => ({
  nome: 'Novo Usuário',
  email: `novo${Date.now()}${novoCpf}@teste.com`,
  cpf: cpfs[novoCpf++ % cpfs.length],
  telefone: '11999990000',
  data_nascimento: '1990-01-01',
  profile_password: 'senha12345',
  ...extra,
})

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildTestApp(rotas, '/api')
  a = await createActors(app)
})

afterAll(async () => {
  await app.close()
  await sequelize.close()
})

describe('1. /profile/me não altera papel, status nem senha', () => {
  it('USER manda role SUPER-ADMIN → continua USER', async () => {
    const r = await app.inject({
      method: 'PUT',
      url: '/api/profile/me',
      headers: a.userA.auth,
      payload: { nome: 'Usuária A Editada', role: 'SUPER-ADMIN', status: 'ativo', total_custo_brl: 0, profile_password: 'outrasenha' },
    })
    expect(r.statusCode).toBe(200)
    expect(r.json().data.nome).toBe('Usuária A Editada')
    expect(await roleNoBanco(a.userA.id)).toBe('USER')
    const hash = (await Profile.unscoped().findByPk(a.userA.id))!.get('profile_password') as string
    const bcrypt = (await import('bcryptjs')).default
    expect(await bcrypt.compare('senha12345', hash)).toBe(true)
  })
})

describe('2. gestão de usuários', () => {
  it('USER não lista, não cria, não edita e não exclui usuários', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/profile', headers: a.userA.auth })).statusCode).toBe(403)
    expect((await app.inject({ method: 'GET', url: `/api/profile/${a.colegaA.id}`, headers: a.userA.auth })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/api/profile', headers: a.userA.auth, payload: novoUsuario({ role: 'SUPER-ADMIN' }) })).statusCode).toBe(403)
    const put = await app.inject({ method: 'PUT', url: `/api/profile/${a.colegaA.id}`, headers: a.userA.auth, payload: { role: 'SUPER-ADMIN', profile_password: 'tomada123' } })
    expect(put.statusCode).toBe(403)
    expect((await app.inject({ method: 'DELETE', url: `/api/profile/${a.colegaA.id}`, headers: a.userA.auth })).statusCode).toBe(403)
    expect(await roleNoBanco(a.colegaA.id)).toBe('USER')
  })

  it('ADMIN não concede SUPER-ADMIN (nem a si mesmo)', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/profile', headers: a.adminA.auth, payload: novoUsuario({ role: 'SUPER-ADMIN' }) })).statusCode).toBe(403)
    expect((await app.inject({ method: 'PUT', url: `/api/profile/${a.colegaA.id}`, headers: a.adminA.auth, payload: { role: 'SUPER-ADMIN' } })).statusCode).toBe(403)
    expect((await app.inject({ method: 'PUT', url: `/api/profile/${a.adminA.id}`, headers: a.adminA.auth, payload: { role: 'SUPER-ADMIN' } })).statusCode).toBe(403)
    expect(await roleNoBanco(a.adminA.id)).toBe('ADMIN')
  })

  it('ADMIN gerencia a própria empresa (cria USER, promove a ADMIN)', async () => {
    const c = await app.inject({ method: 'POST', url: '/api/profile', headers: a.adminA.auth, payload: novoUsuario({ role: 'USER' }) })
    expect(c.statusCode).toBe(201)
    expect(c.json().data.empresa_id).toBe(a.adminA.companyId)
    const p = await app.inject({ method: 'PUT', url: `/api/profile/${c.json().data.id}`, headers: a.adminA.auth, payload: { role: 'ADMIN' } })
    expect(p.statusCode).toBe(200)
    expect(p.json().data.role).toBe('ADMIN')
  })

  it('ADMIN não alcança outra empresa nem o SUPER-ADMIN (404)', async () => {
    for (const alvo of [a.userB.id, a.superAdmin.id]) {
      expect((await app.inject({ method: 'GET', url: `/api/profile/${alvo}`, headers: a.adminA.auth })).statusCode).toBe(404)
      expect((await app.inject({ method: 'PUT', url: `/api/profile/${alvo}`, headers: a.adminA.auth, payload: { nome: 'Invadido' } })).statusCode).toBe(404)
      expect((await app.inject({ method: 'DELETE', url: `/api/profile/${alvo}`, headers: a.adminA.auth })).statusCode).toBe(404)
    }
    const lista = (await app.inject({ method: 'GET', url: '/api/profile', headers: a.adminA.auth })).json().data as any[]
    expect(lista.every((u) => u.empresa_id === a.adminA.companyId)).toBe(true)
  })

  it('SUPER-ADMIN concede qualquer papel', async () => {
    const r = await app.inject({ method: 'PUT', url: `/api/profile/${a.colegaA.id}`, headers: a.superAdmin.auth, payload: { role: 'ADMIN' } })
    expect(r.statusCode).toBe(200)
    expect(await roleNoBanco(a.colegaA.id)).toBe('ADMIN')
    await Profile.update({ role: 'USER' }, { where: { id: a.colegaA.id } })
  })
})

describe('3. empresas', () => {
  const corpo = () => ({
    company: { name: 'Empresa Pirata', code: 'PIR', cnpj: '12345678000199', email: 'pirata@teste.com', phone: '11900000000', plano: 'basico' },
    admin: { nome: 'Pirata', email: 'admin.pirata@teste.com', cpf: '86288366757', telefone: '11900000001', data_nascimento: '1990-01-01', profile_password: 'senha12345' },
  })

  it('criar empresa: sem login → 401; USER/ADMIN → 403', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/companies', payload: corpo() })).statusCode).toBe(401)
    expect((await app.inject({ method: 'POST', url: '/api/companies', headers: a.userA.auth, payload: corpo() })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/api/companies', headers: a.adminA.auth, payload: corpo() })).statusCode).toBe(403)
  })

  it('USER só enxerga a própria empresa', async () => {
    const lista = (await app.inject({ method: 'GET', url: '/api/companies', headers: a.userA.auth })).json().data as any[]
    expect(lista.map((e) => e.id)).toEqual([a.userA.companyId])
    expect((await app.inject({ method: 'GET', url: `/api/companies/${a.userB.companyId}`, headers: a.userA.auth })).statusCode).toBe(404)
    expect((await app.inject({ method: 'GET', url: `/api/companies/${a.userA.companyId}`, headers: a.userA.auth })).statusCode).toBe(200)
  })

  it('editar/excluir empresa: só SUPER-ADMIN', async () => {
    expect((await app.inject({ method: 'PUT', url: `/api/companies/${a.adminA.companyId}`, headers: a.adminA.auth, payload: { name: 'Hackeada' } })).statusCode).toBe(403)
    expect((await app.inject({ method: 'DELETE', url: `/api/companies/${a.userB.companyId}`, headers: a.adminA.auth })).statusCode).toBe(403)
    const todas = (await app.inject({ method: 'GET', url: '/api/companies', headers: a.superAdmin.auth })).json().data as any[]
    expect(todas.length).toBeGreaterThanOrEqual(3)
  })
})

describe('4 e 5. mensagens e documentos ficam com o dono', () => {
  let msgA = ''
  let convA = ''
  let docA = ''

  beforeAll(async () => {
    const conv = await Conversation.create({ user_id: a.userA.id, title: 'Conversa sigilosa' } as any)
    convA = conv.get('id') as string
    msgA = (await Messages.create({ conversations_id: convA, content: 'segredo do cliente', role: 'user' } as any)).get('id') as string
    docA = (
      await Documents.create({ user_id: a.userA.id, original_name: 'contrato.pdf', storage_path: 'x/contrato.pdf', file_type: 'application/pdf', file_size: 10, status: 'concluido', progress: 100 } as any)
    ).get('id') as string
  })

  it('outro usuário não lista, não lê, não altera e não apaga as mensagens', async () => {
    const lista = (await app.inject({ method: 'GET', url: '/api/messages', headers: a.userB.auth })).json().data ?? []
    expect(lista.some((m: any) => m.id === msgA)).toBe(false)
    expect((await app.inject({ method: 'GET', url: `/api/messages/${msgA}`, headers: a.userB.auth })).statusCode).toBe(404)
    expect((await app.inject({ method: 'PUT', url: `/api/messages/${msgA}`, headers: a.userB.auth, payload: { content: 'adulterada' } })).statusCode).toBe(404)
    expect((await app.inject({ method: 'DELETE', url: `/api/messages/${msgA}`, headers: a.userB.auth })).statusCode).toBe(404)
    expect((await app.inject({ method: 'POST', url: '/api/messages', headers: a.userB.auth, payload: { conversations_id: convA, content: 'intrusa', role: 'user' } })).statusCode).toBe(404)
    expect((await Messages.findByPk(msgA))!.get('content')).toBe('segredo do cliente')
    // o dono continua acessando
    const doDono = (await app.inject({ method: 'GET', url: '/api/messages', headers: a.userA.auth })).json().data as any[]
    expect(doDono.map((m) => m.id)).toContain(msgA)
  })

  it('outro usuário (mesmo ADMIN) não lista, não lê, não altera e não apaga os documentos', async () => {
    for (const ator of [a.userB, a.adminA]) {
      const lista = (await app.inject({ method: 'GET', url: '/api/documents', headers: ator.auth })).json().data ?? []
      expect(lista.some((d: any) => d.id === docA)).toBe(false)
      expect((await app.inject({ method: 'GET', url: `/api/documents/${docA}`, headers: ator.auth })).statusCode).toBe(404)
    }
    expect((await app.inject({ method: 'PUT', url: `/api/documents/${docA}`, headers: a.adminA.auth, payload: { original_name: 'trocado.pdf' } })).statusCode).toBe(404)
    expect((await app.inject({ method: 'DELETE', url: `/api/documents/${docA}`, headers: a.adminA.auth })).statusCode).toBe(404)
    expect((await Documents.findByPk(docA))!.get('original_name')).toBe('contrato.pdf')
    const doDono = (await app.inject({ method: 'GET', url: `/api/documents/${docA}`, headers: a.userA.auth })).statusCode
    expect(doDono).toBe(200)
  })

  it('criar documento usa o dono do token, não o user_id do corpo', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/documents',
      headers: a.adminA.auth,
      payload: { user_id: a.userB.id, original_name: 'plantado.pdf', storage_path: 'y', file_type: 'application/pdf', file_size: 1, status: 'enviando', progress: 0 },
    })
    expect(r.statusCode).toBe(200)
    expect(r.json().data.user_id).toBe(a.adminA.id)
  })
})

describe('6. token provisório do 2FA não é sessão', () => {
  let real: FastifyInstance
  const SEGREDO = 'segredo-de-teste-2fa'

  beforeAll(async () => {
    process.env.JWT_SECRET = SEGREDO
    const { default: authPlugin } = await import('../src/plugins/authPlugin.js')
    const { authorize } = await import('../src/middleware/authorize.js')
    const { errorHandler } = await import('../src/middleware/errorHandler.js')
    real = Fastify()
    real.setErrorHandler(errorHandler)
    await real.register(authPlugin)
    real.after(() => {
      real.get('/sessao', { preHandler: [real.authenticate] }, async () => ({ ok: true }))
      real.get('/admin', { preHandler: [authorize('ADMIN')] }, async () => ({ ok: true }))
    })
    await real.ready()
  })

  afterAll(async () => {
    await real.close()
  })

  const get = (url: string, token: string) => real.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } })

  it('token com isPreAuth é recusado, mesmo assinado com o segredo de sessão', async () => {
    const pre = jwt.sign({ id: a.userA.id, isPreAuth: true }, SEGREDO, { expiresIn: '5m' })
    expect((await get('/sessao', pre)).statusCode).toBe(401)
    expect((await get('/admin', pre)).statusCode).toBe(401)
  })

  it('o preAuthToken emitido pelo login não vale como sessão', async () => {
    await Profile.update({ two_factor_enabled: true, two_factor_secret: 'JBSWY3DPEHPK3PXP' } as any, { where: { id: a.colegaA.id } })
    const email = (await Profile.findByPk(a.colegaA.id))!.get('email') as string
    const { AuthService } = await import('../src/services/AuthService.js')
    const r = await AuthService.login({ email, profile_password: 'senha12345' } as any)
    expect(r.requires_2fa).toBe(true)
    expect((await get('/sessao', r.preAuthToken)).statusCode).toBe(401)
  })

  it('token de sessão normal continua valendo', async () => {
    const ok = jwt.sign({ id: a.adminA.id, role: 'ADMIN', empresa_id: a.adminA.companyId }, SEGREDO)
    expect((await get('/sessao', ok)).statusCode).toBe(200)
    expect((await get('/admin', ok)).statusCode).toBe(200)
  })
})
