/**
 * Spec 004 — US1 / FR-001, FR-002, FR-003, FR-005: rotas genéricas sem dono e chat antigo removidos.
 * Usa a mesma lista de rotas do server.ts (registerApiRoutes): o que não estiver nela responde 404.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import { registerApiRoutes } from '../src/routes/index.js'
import Profile from '../src/models/profile.js'
import swagger from '@fastify/swagger'
import fastifyJwt from '@fastify/jwt'
import Fastify from 'fastify'

const ID = '00000000-0000-4000-8000-000000000001'

/** FR-001 e FR-002 (contracts/api.md A.2): método, caminho e corpo mínimo. */
const REMOVIDAS: Array<[string, string, object?]> = [
    ['GET', '/api/documents_tags'],
    ['POST', '/api/documents_tags', { name: 'x' }],
    ['GET', `/api/documents_tags/${ID}`],
    ['GET', '/api/documents_tags_relations'],
    ['POST', '/api/documents_tags_relations', {}],
    ['GET', '/api/documents_analyses'],
    ['POST', '/api/documents_analyses', {}],
    ['GET', '/api/activity_logs'],
    ['POST', '/api/activity_logs', {}],
    ['GET', '/api/user_activity_log'],
    ['POST', '/api/user_activity_log', {}],
    ['GET', '/api/user_roles'],
    ['POST', '/api/user_roles', {}],
    ['DELETE', `/api/user_roles/${ID}`],
    ['POST', '/api/chat/message', { content: 'x' }],
    ['POST', '/api/chat/new', { content: 'x' }],
    ['GET', `/api/chat/history/${ID}`],
    ['GET', '/api/chat/conversations'],
    ['DELETE', `/api/chat/conversation/${ID}`],
]

let app: FastifyInstance
let a: Actors
const tokens: Record<string, string> = {}

beforeAll(async () => {
    await sequelize.sync({ force: true })
    app = await buildTestApp(registerApiRoutes, '')
    a = await createActors(app)
    await Profile.update({ role: 'ADMIN' }, { where: { id: a.userB.id } })
    tokens.USER = a.userA.token
    tokens.ADMIN = app.jwt.sign({ id: a.userB.id, role: 'ADMIN', empresa_id: a.userB.companyId })
    tokens['SUPER-ADMIN'] = a.superAdmin.token
})

afterAll(async () => {
    await app.close()
})

describe('Rotas legadas removidas (US1)', () => {
    for (const papel of ['USER', 'ADMIN', 'SUPER-ADMIN']) {
        it(`${papel}: todas as rotas de A.2 respondem 404`, async () => {
            for (const [method, url, payload] of REMOVIDAS) {
                const res = await app.inject({
                    method: method as 'GET', url, headers: { authorization: `Bearer ${tokens[papel]}` }, ...(payload ? { payload } : {}),
                })
                expect(res.statusCode, `${method} ${url}`).toBe(404)
            }
        })
    }

    it('a transcrição por voz continua no mesmo endereço (FR-003)', async () => {
        const res = await app.inject({ method: 'POST', url: '/api/chat/transcribe', headers: { authorization: `Bearer ${tokens.USER}` } })
        expect(res.statusCode).not.toBe(404)
        expect(res.statusCode).toBeLessThan(500)
    })

    it('as rotas em uso continuam registradas', async () => {
        const h = { authorization: `Bearer ${tokens.USER}` }
        expect((await app.inject({ method: 'GET', url: '/api/conversations/me', headers: h })).statusCode).toBe(200)
        expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).not.toBe(404)
    })

    it('o Swagger não lista as rotas removidas (FR-006)', async () => {
        // Instância própria: o swagger precisa ficar no mesmo contexto que as rotas
        const doc = Fastify()
        await doc.register(fastifyJwt, { secret: 'swagger-test' })
        doc.decorate('authenticate', async () => {})
        doc.decorate('requireSuperAdmin', async () => {})
        await doc.register(swagger, {
            openapi: {
                info: { title: 't', version: '1' },
                components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
            },
        })
        await registerApiRoutes(doc)
        await doc.ready()
        const caminhos = Object.keys(doc.swagger().paths ?? {})
        await doc.close()
        expect(caminhos).toContain('/api/chat/transcribe')
        for (const prefixo of ['/api/documents_tags', '/api/documents_analyses', '/api/activity_logs', '/api/user_activity_log', '/api/user_roles', '/api/chat/message', '/api/chat/new', '/api/chat/history', '/api/chat/conversations', '/api/chat/conversation/']) {
            expect(caminhos.filter((c) => c.startsWith(prefixo)), prefixo).toEqual([])
        }
    })
})
