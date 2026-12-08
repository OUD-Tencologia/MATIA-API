/**
 * Spec 003 — US3 (FR-012 a FR-015): custo e uso como vieram do RAG. Custo desconhecido (null)
 * nunca vira zero: fica fora do total e conta como "pendente". Replay não conta de novo.
 * Os contadores só mudam pelos fluxos de IA — nunca pela edição do perfil.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { axiosPost } = vi.hoisted(() => ({ axiosPost: vi.fn() }))
vi.mock('axios', () => ({ default: { post: axiosPost }, post: axiosPost }))
vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import chatMatiaRoutes from '../src/routes/chatMatiaRoutes.js'
import profileRoutes from '../src/routes/profileRoutes.js'
import LlmConfig from '../src/models/LlmConfig.js'
import Profile from '../src/models/profile.js'
import RagOperation from '../src/models/RagOperation.js'

let app: FastifyInstance
let a: Actors
let seq = 0
const novaChave = () => `chave-custo-${String(++seq).padStart(8, '0')}`

function resposta(cost: unknown, usage: unknown = { llm: { total_tokens: 100 }, embedding: { total_tokens: 20 } }) {
    return { data: { answer: 'Ok.', sources: [], metadata: { interaction_id: `int-${seq}`, usage, cost } } }
}
const perguntar = (chave: string) =>
    app.inject({ method: 'POST', url: '/api/matia/ask', headers: { ...a.userA.auth, 'idempotency-key': chave }, payload: { question: 'Prazo?' } })

async function contadores() {
    const p = (await Profile.findByPk(a.userA.id))!
    return {
        consultas: Number(p.get('total_consultas')),
        tokens: Number(p.get('total_tokens')),
        custo: Number(p.get('total_custo_brl')),
        pendentes: Number(p.get('consultas_custo_pendente')),
    }
}

beforeAll(async () => {
    await sequelize.sync({ force: true })
    app = await buildTestApp(async (f) => {
        await f.register(chatMatiaRoutes)
        await f.register(profileRoutes, { prefix: '/profile' })
    }, '/api')
    a = await createActors(app)
    await LlmConfig.create({
        provider: 'gemini', ia: 'gemini', ia_model: 'gemini-test', api_key: 'k', nome: 'Padrão',
        ativo: true, padrao: true, max_tokens: 1000, temperatura: 0.2, limite_custo: 10,
    } as any)
})
afterAll(async () => { await app.close(); await sequelize.close() })
beforeEach(() => axiosPost.mockReset())

describe('Custo e uso por consulta', () => {
    it('brl null: total inalterado, +1 pendente, resposta com brl null (não 0) e status preservados', async () => {
        const antes = await contadores()
        const chave = novaChave()
        axiosPost.mockResolvedValueOnce(resposta({
            total: { usd: 0.02, brl: null, pricing_status: 'priced' },
            exchange_rate: { usd_brl: null, exchange_status: 'pending' },
        }))
        const res = await perguntar(chave)
        expect(res.statusCode).toBe(200)
        expect(res.json().cost).toEqual({
            total: { usd: 0.02, brl: null, pricing_status: 'priced' },
            exchange_rate: { usd_brl: null, exchange_status: 'pending' },
        })
        const depois = await contadores()
        expect(depois.custo).toBeCloseTo(antes.custo)
        expect(depois.pendentes).toBe(antes.pendentes + 1)
        expect(depois.consultas).toBe(antes.consultas + 1)
        expect(depois.tokens).toBe(antes.tokens + 120) // llm + embedding

        const op = await RagOperation.findOne({ where: { idempotency_key: chave } })
        expect(op!.cost_brl).toBeNull()
        expect(Number(op!.cost_usd)).toBeCloseTo(0.02)
        expect(op!.pricing_status).toBe('priced')
        expect(op!.exchange_status).toBe('pending')
        expect(op!.usage_source).toBe('metadata')
        expect(op!.usage).toEqual({ llm: { total_tokens: 100 }, embedding: { total_tokens: 20 } })
    })

    it('custo zero conhecido soma 0 e não conta como pendente', async () => {
        const antes = await contadores()
        axiosPost.mockResolvedValueOnce(resposta({ total: { usd: 0, brl: 0, pricing_status: 'priced' } }))
        const res = await perguntar(novaChave())
        expect(res.json().cost.total.brl).toBe(0)
        const depois = await contadores()
        expect(depois.custo).toBeCloseTo(antes.custo)
        expect(depois.pendentes).toBe(antes.pendentes)
        expect(depois.consultas).toBe(antes.consultas + 1)
    })

    it('custo conhecido entra no total', async () => {
        const antes = await contadores()
        axiosPost.mockResolvedValueOnce(resposta({ total: { usd: 0.1, brl: 0.55, pricing_status: 'priced' } }))
        await perguntar(novaChave())
        expect((await contadores()).custo).toBeCloseTo(antes.custo + 0.55)
    })

    it('sem bloco cost: custo null (não zero) e pendente +1', async () => {
        const antes = await contadores()
        axiosPost.mockResolvedValueOnce({ data: { answer: 'Ok.', sources: [], metadata: { interaction_id: 'int-sem-custo' } } })
        const res = await perguntar(novaChave())
        expect(res.json().cost).toBeNull() // desconhecido: null, nunca { brl: 0 }
        expect(res.json().usage).toBeNull()
        const depois = await contadores()
        expect(depois.pendentes).toBe(antes.pendentes + 1)
        expect(depois.tokens).toBe(antes.tokens)
    })

    it('replay não altera nenhum contador e devolve o mesmo custo', async () => {
        const chave = novaChave()
        axiosPost.mockResolvedValueOnce(resposta({ total: { usd: 0.1, brl: 0.5, pricing_status: 'priced' } }))
        const r1 = await perguntar(chave)
        const antes = await contadores()
        const r2 = await perguntar(chave)
        expect(r2.json().operation.replayed).toBe(true)
        expect(r2.json().cost).toEqual(r1.json().cost)
        expect(r2.json().usage).toEqual(r1.json().usage)
        expect(await contadores()).toEqual(antes)
        expect(axiosPost).toHaveBeenCalledTimes(1)
    })
})

describe('Perfil', () => {
    it('GET /api/profile/me devolve consultas_custo_pendente e os totais', async () => {
        const res = await app.inject({ method: 'GET', url: '/api/profile/me', headers: a.userA.auth })
        expect(res.statusCode).toBe(200)
        const corpo = res.json().data ?? res.json()
        const c = await contadores()
        expect(corpo.consultas_custo_pendente).toBe(c.pendentes)
        expect(corpo.consultas_custo_pendente).toBeGreaterThan(0)
        expect(corpo.total_consultas).toBe(c.consultas)
    })

    it('PUT /api/profile/me não altera papel, status, empresa nem contadores (só os dados pessoais)', async () => {
        const antes = await contadores()
        const res = await app.inject({
            method: 'PUT', url: '/api/profile/me', headers: a.userA.auth,
            payload: { nome: 'Usuária A Editada', role: 'SUPER-ADMIN', status: 'ativo', total_custo_brl: 0, total_consultas: 0, total_tokens: 0 },
        })
        expect(res.statusCode).toBe(200)
        const p = (await Profile.findByPk(a.userA.id))!
        expect(p.get('nome')).toBe('Usuária A Editada')
        expect(p.get('role')).toBe('USER')
        expect(await contadores()).toEqual(antes)
    })
})

describe('Gestão de usuários exige administrador', () => {
    it('USER não lista, cria, edita nem apaga usuários (403)', async () => {
        const h = a.userA.auth
        const id = a.userA.id
        expect((await app.inject({ method: 'GET', url: '/api/profile', headers: h })).statusCode).toBe(403)
        expect((await app.inject({ method: 'GET', url: `/api/profile/${id}`, headers: h })).statusCode).toBe(403)
        expect((await app.inject({ method: 'PUT', url: `/api/profile/${id}`, headers: h, payload: { role: 'SUPER-ADMIN' } })).statusCode).toBe(403)
        expect((await app.inject({ method: 'DELETE', url: `/api/profile/${a.userB.id}`, headers: h })).statusCode).toBe(403)
        expect((await app.inject({
            method: 'POST', url: '/api/profile', headers: h,
            payload: { nome: 'Intrusa', email: 'intrusa@teste.com', cpf: '12345678901', telefone: '11999999999', data_nascimento: '1990-01-01', profile_password: 'segredo123', role: 'SUPER-ADMIN' },
        })).statusCode).toBe(403)
        expect((await Profile.findByPk(id))!.get('role')).toBe('USER')
    })

    it('ADMIN não atribui o papel SUPER-ADMIN', async () => {
        await Profile.update({ role: 'ADMIN' }, { where: { id: a.userB.id } })
        const tokenAdmin = app.jwt.sign({ id: a.userB.id, role: 'ADMIN', empresa_id: (await Profile.findByPk(a.userB.id))!.get('empresa_id') })
        const res = await app.inject({
            method: 'PUT', url: `/api/profile/${a.userB.id}`, headers: { authorization: `Bearer ${tokenAdmin}` },
            payload: { role: 'SUPER-ADMIN' },
        })
        expect(res.statusCode).toBe(403)
        expect((await Profile.findByPk(a.userB.id))!.get('role')).toBe('ADMIN')
    })

    it('ADMIN cria outro ADMIN, sempre na própria empresa (regra confirmada em 2026-12-08)', async () => {
        await Profile.update({ role: 'ADMIN' }, { where: { id: a.userB.id } })
        const empresaDoAdmin = (await Profile.findByPk(a.userB.id))!.get('empresa_id') as string
        const empresaDeOutro = (await Profile.findByPk(a.userA.id))!.get('empresa_id') as string
        const tokenAdmin = app.jwt.sign({ id: a.userB.id, role: 'ADMIN', empresa_id: empresaDoAdmin })
        const res = await app.inject({
            method: 'POST', url: '/api/profile', headers: { authorization: `Bearer ${tokenAdmin}` },
            payload: {
                nome: 'Novo Admin', email: 'novo.admin@teste.com', cpf: '70458126390', telefone: '11977776666',
                data_nascimento: '1990-01-01', profile_password: 'segredo123', role: 'ADMIN', empresa_id: empresaDeOutro,
            },
        })
        expect(res.statusCode).toBe(201)
        const criado = await Profile.findOne({ where: { email: 'novo.admin@teste.com' } })
        expect(criado!.get('role')).toBe('ADMIN')
        expect(criado!.get('empresa_id')).toBe(empresaDoAdmin)
    })

    it('SUPER-ADMIN continua podendo listar usuários', async () => {
        expect((await app.inject({ method: 'GET', url: '/api/profile', headers: a.superAdmin.auth })).statusCode).toBe(200)
    })
})
