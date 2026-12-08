/**
 * Spec 004 — US3: GET /api/dashboard (contracts/api.md A.1, data-model.md §Indicadores).
 * Fonte: rag_operations concluídas; escopo pelo papel; nunca pergunta nem resposta.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import dashboardRoutes from '../src/routes/dashboardRoutes.js'
import RagOperation from '../src/models/RagOperation.js'
import { DashboardService } from '../src/services/DashboardService.js'

const DIA = 24 * 60 * 60 * 1000
const NOW = new Date()
const atras = (dias: number) => new Date(NOW.getTime() - dias * DIA)
const PERGUNTA = 'pergunta sigilosa do cliente'

let app: FastifyInstance
let a: Actors
let adminA: Record<string, string>
let adminSemEmpresa: Record<string, string>

async function op(o: {
  user: string
  company: string | null
  quando: Date
  status?: 'completed' | 'failed'
  cost?: string | null
  usage?: Record<string, unknown> | null
  kind?: 'ask' | 'document_ask' | 'upload'
}) {
  const criada = await RagOperation.create({
    idempotency_key: randomUUID(),
    kind: o.kind ?? 'ask',
    user_id: o.user,
    company_id: o.company,
    request_fingerprint: 'fp',
    rag_request: { question: PERGUNTA },
    status: o.status ?? 'completed',
    cost_brl: o.cost === undefined ? null : o.cost,
    usage: o.usage ?? null,
  })
  // created_at é preenchido pelo Sequelize; a data da operação é ajustada direto no banco
  await sequelize.query('UPDATE rag_operations SET created_at = :quando WHERE id = :id', {
    replacements: { quando: o.quando, id: criada.id },
  })
  return criada.id
}

const get = (url: string, headers: Record<string, string>) => app.inject({ method: 'GET', url, headers })

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildTestApp(dashboardRoutes, '/api')
  a = await createActors(app)
  adminA = { authorization: `Bearer ${app.jwt.sign({ id: a.userA.id, empresa_id: a.userA.companyId, role: 'ADMIN' })}` }
  adminSemEmpresa = { authorization: `Bearer ${app.jwt.sign({ id: a.userA.id, empresa_id: null, role: 'ADMIN' })}` }

  const A = a.userA.companyId
  const B = a.userB.companyId
  // Empresa A, período atual (30d): 3 concluídas
  await op({ user: a.userA.id, company: A, quando: atras(1), cost: '0.5', usage: { llm: { total_tokens: 100 }, embedding: { total_tokens: 20 } } })
  await op({ user: a.userA.id, company: A, quando: atras(2), cost: null, usage: { llm: { total_tokens: 50 } }, kind: 'document_ask' })
  await op({ user: a.suspended.id, company: A, quando: atras(3), cost: '0', kind: 'upload' })
  // Empresa A: falha (não conta), período anterior e fora de tudo
  await op({ user: a.userA.id, company: A, quando: atras(1), status: 'failed', cost: '1.0' })
  await op({ user: a.userA.id, company: A, quando: atras(40), cost: '2.0' })
  await op({ user: a.userA.id, company: A, quando: atras(100), cost: '7.0' })
  // Empresa B e operação de SUPER-ADMIN (sem empresa)
  await op({ user: a.userB.id, company: B, quando: atras(1), cost: '9.0', usage: { llm: { total_tokens: 1000 } } })
  await op({ user: a.superAdmin.id, company: null, quando: atras(1), cost: '0.25' })
})

afterAll(async () => {
  await app.close()
  await sequelize.close()
})

describe('GET /api/dashboard — escopo pelo papel', () => {
  it('(a) ADMIN vê só a própria empresa; company_id da query é ignorado', async () => {
    const res = await get(`/api/dashboard?company_id=${a.userB.companyId}`, adminA)
    expect(res.statusCode).toBe(200)
    const d = res.json().data
    expect(d.scope).toEqual({ company_id: a.userA.companyId, all_companies: false, reason: null })
    expect(d.summary.queries).toBe(3)
    expect(d.summary.cost_brl).toBeCloseTo(0.5)
    expect(d.recent.every((r: { user: { id: string } }) => r.user.id !== a.userB.id)).toBe(true)
  })

  it('(b) SUPER-ADMIN sem filtro soma todas; com company_id filtra', async () => {
    const todas = (await get('/api/dashboard', a.superAdmin.auth)).json().data
    expect(todas.scope).toEqual({ company_id: null, all_companies: true, reason: null })
    expect(todas.summary.queries).toBe(5)
    expect(todas.summary.cost_brl).toBeCloseTo(9.75)
    expect(todas.summary.tokens).toBe(1170)

    const soB = (await get(`/api/dashboard?company_id=${a.userB.companyId}`, a.superAdmin.auth)).json().data
    expect(soB.scope.company_id).toBe(a.userB.companyId)
    expect(soB.summary.queries).toBe(1)
    expect(soB.summary.cost_brl).toBeCloseTo(9)
  })

  it('(c) USER recebe 403; sem token, 401', async () => {
    expect((await get('/api/dashboard', a.userA.auth)).statusCode).toBe(403)
    expect((await get('/api/dashboard', {})).statusCode).toBe(401)
  })

  it('(d) ADMIN sem empresa recebe zeros e reason NO_COMPANY', async () => {
    const d = (await get('/api/dashboard', adminSemEmpresa)).json().data
    expect(d.scope).toEqual({ company_id: null, all_companies: false, reason: 'NO_COMPANY' })
    expect(d.summary).toEqual({ queries: 0, tokens: 0, cost_brl: 0, pending_cost_queries: 0, active_users: 0 })
    expect(d.recent).toEqual([])
    expect(d.series.every((s: { queries: number }) => s.queries === 0)).toBe(true)
  })

  it('(k) period inválido → 400', async () => {
    expect((await get('/api/dashboard?period=2d', adminA)).statusCode).toBe(400)
    expect((await get('/api/dashboard?company_id=nao-e-uuid', a.superAdmin.auth)).statusCode).toBe(400)
  })
})

describe('GET /api/dashboard — indicadores', () => {
  it('(e)(f)(g) só concluídas; custo nulo vai para pendentes; custo zero é zero conhecido; tokens llm+embedding; usuários distintos', async () => {
    const { summary } = (await get('/api/dashboard?period=30d', adminA)).json().data
    expect(summary).toEqual({ queries: 3, tokens: 170, cost_brl: 0.5, pending_cost_queries: 1, active_users: 2 })
  })

  it('(h) previous é o período anterior de mesma duração', async () => {
    const { previous } = (await get('/api/dashboard?period=30d', adminA)).json().data
    expect(previous).toEqual({ queries: 1, tokens: 0, cost_brl: 2, pending_cost_queries: 0, active_users: 1 })
  })

  it('(i) series cobre o período inteiro, com zeros, em dias/semanas/meses do fuso APP_TIMEZONE', async () => {
    const tz = process.env['APP_TIMEZONE'] || 'America/Cuiaba'
    const horaLocal = (iso: string) =>
      new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
    const diaLocal = (iso: string, opt: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opt }).format(new Date(iso))

    const casos = [
      { period: '7d', bucket: 'day', min: 7, max: 8 },
      { period: '30d', bucket: 'day', min: 30, max: 31 },
      { period: '90d', bucket: 'week', min: 13, max: 14 },
      { period: '1y', bucket: 'month', min: 12, max: 13 },
    ] as const
    for (const c of casos) {
      const d = (await get(`/api/dashboard?period=${c.period}`, adminA)).json().data
      expect(d.period.bucket).toBe(c.bucket)
      expect(d.series.length).toBeGreaterThanOrEqual(c.min)
      expect(d.series.length).toBeLessThanOrEqual(c.max)
      // em ordem, começando à meia-noite local, cobrindo de `from` até `to`
      expect(new Date(d.series[0].start).getTime()).toBeLessThanOrEqual(new Date(d.period.from).getTime())
      expect(new Date(d.series.at(-1).start).getTime()).toBeLessThan(new Date(d.period.to).getTime())
      for (const s of d.series) {
        expect(horaLocal(s.start)).toBe('00:00')
        if (c.bucket === 'week') expect(diaLocal(s.start, { weekday: 'short' })).toBe('Mon')
        if (c.bucket === 'month') expect(diaLocal(s.start, { day: 'numeric' })).toBe('1')
      }
      for (let i = 1; i < d.series.length; i++) {
        expect(new Date(d.series[i].start).getTime()).toBeGreaterThan(new Date(d.series[i - 1].start).getTime())
      }
      // a soma da série é o resumo; os intervalos sem operação vêm zerados
      const soma = d.series.reduce((t: number, s: { queries: number }) => t + s.queries, 0)
      expect(soma).toBe(d.summary.queries)
      expect(d.series.some((s: { queries: number }) => s.queries === 0)).toBe(true)
    }
  })

  it('(j) recent: no máximo 10, mais recentes primeiro, custo pendente null, sem pergunta nem resposta', async () => {
    for (let i = 0; i < 9; i++) {
      await op({ user: a.userB.id, company: a.userB.companyId, quando: atras(5), cost: '1' })
    }
    const res = await get('/api/dashboard', a.superAdmin.auth)
    const { recent } = res.json().data
    expect(recent).toHaveLength(10)
    for (let i = 1; i < recent.length; i++) {
      expect(new Date(recent[i].created_at).getTime()).toBeLessThanOrEqual(new Date(recent[i - 1].created_at).getTime())
    }
    for (const r of recent) {
      expect(Object.keys(r).sort()).toEqual(['cost_brl', 'created_at', 'kind', 'operation_id', 'tokens', 'user'])
    }
    expect(recent.some((r: { user: { nome: string | null } }) => r.user.nome === 'Usuária A')).toBe(true)
    expect(res.body).not.toContain(PERGUNTA)

    const doAdmin = (await get('/api/dashboard', adminA)).json().data.recent
    const pendente = doAdmin.find((r: { kind: string }) => r.kind === 'document_ask')
    expect(pendente.cost_brl).toBeNull()
    expect(pendente.tokens).toBe(50)
  })

  it('serviço: período vazio devolve série zerada e totais zero', async () => {
    const d = await DashboardService.build(
      { role: 'SUPER-ADMIN', companyId: null },
      '7d',
      undefined,
      new Date('2020-01-15T12:00:00Z')
    )
    expect(d.summary.queries).toBe(0)
    expect(d.series.length).toBeGreaterThanOrEqual(7)
    expect(d.series.every((s) => s.queries === 0 && s.cost_brl === 0)).toBe(true)
  })
})
