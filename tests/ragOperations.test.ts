/**
 * Spec 003 — US1 (FR-001 a FR-005, FR-014): cada pergunta é uma operação com chave estável.
 * Reenvio com a mesma chave devolve o mesmo resultado sem nova chamada ao RAG, nova mensagem
 * ou novo lançamento de consumo. Vale para /api/matia/ask e /api/documents/ask.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { axiosPost } = vi.hoisted(() => ({ axiosPost: vi.fn() }))
vi.mock('axios', () => ({ default: { post: axiosPost }, post: axiosPost }))
vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import Fastify, { type FastifyInstance } from 'fastify'
import cors from '@fastify/cors'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import chatMatiaRoutes from '../src/routes/chatMatiaRoutes.js'
import documentsRoutes from '../src/routes/documentsRoutes.js'
import conversationsRoutes from '../src/routes/conversationRoutes.js'
import { corsOptions } from '../src/config/cors.js'
import LlmConfig from '../src/models/LlmConfig.js'
import Conversation from '../src/models/conversation.js'
import Documents from '../src/models/documents.js'
import ConversationDocuments from '../src/models/conversation_documents.js'
import Messages from '../src/models/messages.js'
import Profile from '../src/models/profile.js'
import RagOperation from '../src/models/RagOperation.js'

let app: FastifyInstance
let a: Actors
let conversaDocs: string
let docLocalId: string

let seq = 0
const novaChave = () => `chave-operacao-${String(++seq).padStart(8, '0')}`

function respostaRag(answer: string, extra: Record<string, unknown> = {}) {
    return {
        data: {
            answer,
            sources: [],
            confidence: 0.82,
            validation_status: 'validado',
            risk_level: 'baixo',
            metadata: {
                interaction_id: `int-${seq}`,
                usage: { llm: { input_tokens: 10, output_tokens: 20, total_tokens: 30 } },
                cost: {
                    total: { usd: 0.01, brl: 0.05, pricing_status: 'priced' },
                    exchange_rate: { usd_brl: 5, exchange_status: 'ok' },
                },
            },
            ...extra,
        },
    }
}

const totalConsultas = async (userId: string) =>
    Number((await Profile.findByPk(userId))!.get('total_consultas') ?? 0)
const mensagensDe = async (conversationId: string) =>
    Messages.count({ where: { conversations_id: conversationId } })

beforeAll(async () => {
    await sequelize.sync({ force: true })
    app = await buildTestApp(async (f) => {
        await f.register(chatMatiaRoutes)
        await f.register(documentsRoutes, { prefix: '/documents' })
        await f.register(conversationsRoutes, { prefix: '/conversations' })
    }, '/api')
    a = await createActors(app)
    await LlmConfig.create({
        provider: 'gemini', ia: 'gemini', ia_model: 'gemini-test', api_key: 'chave-do-provedor', nome: 'Padrão',
        ativo: true, padrao: true, max_tokens: 1000, temperatura: 0.2, limite_custo: 10,
    } as any)
    const conversa = await Conversation.create({ user_id: a.userA.id, company_id: a.userA.companyId, title: 'Docs' } as any)
    conversaDocs = conversa.get('id') as string
    const doc = await Documents.create({
        user_id: a.userA.id, original_name: 'contrato.pdf', storage_path: 'users/a/contrato.pdf', file_type: 'application/pdf',
        file_size: 10, status: 'completo', progress: 100, rag_document_id: 'rag-doc-1',
    } as any)
    docLocalId = doc.get('id') as string
    await ConversationDocuments.create({ conversation_id: conversaDocs, document_id: docLocalId } as any)
})

afterAll(async () => {
    await app.close()
    await sequelize.close()
})

beforeEach(() => {
    axiosPost.mockReset()
})

type Caso = {
    nome: string
    url: string
    payload: () => Record<string, unknown>
    outraPergunta: () => Record<string, unknown>
    resposta: (texto: string) => ReturnType<typeof respostaRag>
}

const casos: Caso[] = [
    {
        nome: '/api/matia/ask',
        url: '/api/matia/ask',
        payload: () => ({ question: 'Qual o prazo da contestação?' }),
        outraPergunta: () => ({ question: 'Qual o prazo do recurso?' }),
        resposta: (t) => respostaRag(t),
    },
    {
        nome: '/api/documents/ask',
        url: '/api/documents/ask',
        payload: () => ({ question: 'Resuma o contrato', conversation_id: conversaDocs }),
        outraPergunta: () => ({ question: 'Qual a multa?', conversation_id: conversaDocs }),
        resposta: (t) =>
            respostaRag(t, {
                sources: [{ document_id: 'rag-doc-1', filename: 'contrato.pdf', trecho: 'cláusula 1', score: 0.9, page_start: 2, page_end: 3 }],
            }),
    },
]

/** Corpo da resposta: o chat devolve direto, a rota documental embrulha em { data } */
const corpo = (res: { json: () => any }) => res.json().data ?? res.json()

describe.each(casos)('$nome', (c) => {
    const perguntar = (payload: Record<string, unknown>, chave?: string) =>
        app.inject({
            method: 'POST',
            url: c.url,
            headers: { ...a.userA.auth, ...(chave ? { 'idempotency-key': chave } : {}) },
            payload,
        })

    it('sem Idempotency-Key → 400 IDEMPOTENCY_KEY_REQUIRED, sem chamar o RAG', async () => {
        const res = await perguntar(c.payload())
        expect(res.statusCode).toBe(400)
        expect(res.json().error.code).toBe('IDEMPOTENCY_KEY_REQUIRED')
        expect(axiosPost).not.toHaveBeenCalled()
    })

    it('chave fora do formato → 400', async () => {
        const res = await perguntar(c.payload(), 'curta')
        expect(res.statusCode).toBe(400)
        expect(axiosPost).not.toHaveBeenCalled()
    })

    it('mesma chave + mesmo pedido: 1 chamada ao RAG, 2 mensagens, consumo contado 1 vez, replay marcado', async () => {
        const chave = novaChave()
        const consultasAntes = await totalConsultas(a.userA.id)
        axiosPost.mockResolvedValueOnce(c.resposta('Resposta única.'))

        const r1 = await perguntar(c.payload(), chave)
        expect(r1.statusCode).toBe(200)
        const b1 = corpo(r1)
        expect(b1.operation).toMatchObject({ status: 'completed', replayed: false })
        const conversa = b1.conversation_id as string
        const msgsDepois1 = await mensagensDe(conversa)

        const r2 = await perguntar(c.payload(), chave)
        expect(r2.statusCode).toBe(200)
        const b2 = corpo(r2)

        expect(axiosPost).toHaveBeenCalledTimes(1)
        expect(b2.operation).toEqual({ id: b1.operation.id, status: 'completed', replayed: true })
        expect(b2.answer).toBe('Resposta única.')
        expect(b2.message_id).toBe(b1.message_id)
        expect(b2.interaction_id).toBe(b1.interaction_id)
        expect(b2.cost).toEqual(b1.cost)
        expect(b2.confidence).toBe(0.82)
        expect(await mensagensDe(conversa)).toBe(msgsDepois1)
        expect(await totalConsultas(a.userA.id)).toBe(consultasAntes + 1)
    })

    it('mesma chave + pergunta diferente → 409 IDEMPOTENCY_KEY_CONFLICT, sem chamar o RAG', async () => {
        const chave = novaChave()
        axiosPost.mockResolvedValueOnce(c.resposta('Primeira.'))
        expect((await perguntar(c.payload(), chave)).statusCode).toBe(200)

        const res = await perguntar(c.outraPergunta(), chave)
        expect(res.statusCode).toBe(409)
        expect(res.json().error.code).toBe('IDEMPOTENCY_KEY_CONFLICT')
        expect(axiosPost).toHaveBeenCalledTimes(1)
    })

    it('nova chave com texto idêntico é uma nova pergunta (nova chamada ao RAG)', async () => {
        axiosPost.mockResolvedValue(c.resposta('Outra vez.'))
        await perguntar(c.payload(), novaChave())
        await perguntar(c.payload(), novaChave())
        expect(axiosPost).toHaveBeenCalledTimes(2)
    })

    it('duas requisições simultâneas com a mesma chave: 1 chamada ao RAG; a outra recebe 409 OPERATION_IN_PROGRESS', async () => {
        const chave = novaChave()
        let liberar!: (v: unknown) => void
        axiosPost.mockImplementationOnce(() => new Promise((ok) => { liberar = ok }))

        const primeira = perguntar(c.payload(), chave)
        // espera a primeira chegar ao RAG (operação já gravada como processing)
        await vi.waitFor(() => expect(axiosPost).toHaveBeenCalledTimes(1))

        const segunda = await perguntar(c.payload(), chave)
        expect(segunda.statusCode).toBe(409)
        expect(segunda.json().error.code).toBe('OPERATION_IN_PROGRESS')
        expect(segunda.json().error.details.operation).toMatchObject({ status: 'processing' })

        liberar(c.resposta('Concluída.'))
        expect((await primeira).statusCode).toBe(200)
        expect(axiosPost).toHaveBeenCalledTimes(1)
    })

    it('Idempotency-Key vai ao RAG com o corpo sem temperature/max_tokens; rag_request não guarda credencial', async () => {
        const chave = novaChave()
        axiosPost.mockResolvedValueOnce(c.resposta('Ok.'))
        const res = await perguntar(c.payload(), chave)
        expect(res.statusCode).toBe(200)

        const [, enviado, config] = axiosPost.mock.calls[0]!
        expect(config.headers['Idempotency-Key']).toBe(chave)
        expect(config.headers['X-MATIA-User-ID']).toBe(a.userA.id)
        expect(enviado).toMatchObject({ user_id: a.userA.id })
        expect(enviado).not.toHaveProperty('temperature')
        expect(enviado).not.toHaveProperty('max_tokens')

        const op = await RagOperation.findOne({ where: { idempotency_key: chave } })
        const gravado = JSON.stringify(op!.get('rag_request'))
        expect(gravado).not.toContain('chave-do-provedor')
        expect(gravado).not.toContain('client_api_key')
    })
})

describe('Isolamento do replay', () => {
    it('a mesma chave usada por outro usuário é outra operação (não devolve o resultado do primeiro)', async () => {
        const chave = novaChave()
        axiosPost.mockResolvedValueOnce(respostaRag('Resposta da A.'))
        await app.inject({ method: 'POST', url: '/api/matia/ask', headers: { ...a.userA.auth, 'idempotency-key': chave }, payload: { question: 'Prazo?' } })

        axiosPost.mockResolvedValueOnce(respostaRag('Resposta do B.'))
        const res = await app.inject({ method: 'POST', url: '/api/matia/ask', headers: { ...a.userB.auth, 'idempotency-key': chave }, payload: { question: 'Prazo?' } })
        expect(res.statusCode).toBe(200)
        expect(res.json().answer).toBe('Resposta do B.')
        expect(res.json().operation.replayed).toBe(false)
        expect(axiosPost).toHaveBeenCalledTimes(2)
    })
})

describe('Fontes documentais', () => {
    it('sources[].document_id volta com o ID LOCAL, nunca o ID do RAG (também no replay)', async () => {
        const chave = novaChave()
        axiosPost.mockResolvedValueOnce(casos[1]!.resposta('Com fonte.'))
        const payload = { question: 'Fonte?', conversation_id: conversaDocs }
        const headers = { ...a.userA.auth, 'idempotency-key': chave }

        for (const _ of [1, 2]) {
            const res = await app.inject({ method: 'POST', url: '/api/documents/ask', headers, payload })
            const fonte = res.json().data.sources[0]
            expect(fonte).toMatchObject({ document_id: docLocalId, page_start: 2, page_end: 3 })
            expect(res.body).not.toContain('rag-doc-1')
        }
        expect(axiosPost).toHaveBeenCalledTimes(1)
    })
})

describe('CORS', () => {
    it('preflight com Access-Control-Request-Headers: idempotency-key é permitido', async () => {
        const f = Fastify()
        await f.register(cors, corsOptions())
        f.post('/api/matia/ask', async () => ({}))
        const res = await f.inject({
            method: 'OPTIONS',
            url: '/api/matia/ask',
            headers: {
                origin: 'http://localhost:4200',
                'access-control-request-method': 'POST',
                'access-control-request-headers': 'content-type,authorization,idempotency-key',
            },
        })
        expect(res.statusCode).toBe(204)
        expect(String(res.headers['access-control-allow-headers']).toLowerCase()).toContain('idempotency-key')
        await f.close()
    })
})

describe('Histórico ao reabrir (US6)', () => {
    const historico = async (conversa: string) => {
        const res = await app.inject({ method: 'GET', url: `/api/conversations/${conversa}/messages`, headers: a.userA.auth })
        expect(res.statusCode).toBe(200)
        return ((res.json().data ?? res.json()).messages as any[])
    }

    it('resposta documental volta com fontes (ID local, páginas), validação e risco iguais aos da 1ª exibição', async () => {
        axiosPost.mockResolvedValueOnce(casos[1]!.resposta('Resposta com fonte.'))
        const original = (await app.inject({
            method: 'POST', url: '/api/documents/ask', headers: { ...a.userA.auth, 'idempotency-key': novaChave() },
            payload: { question: 'Qual a cláusula?', conversation_id: conversaDocs },
        })).json().data

        const resposta = (await historico(conversaDocs)).find((m) => m.id === original.message_id)
        expect(resposta.content).toBe(original.answer)
        expect(resposta.metadata.sources).toEqual(original.sources)
        expect(resposta.metadata.sources[0]).toMatchObject({ document_id: docLocalId, page_start: 2, page_end: 3 })
        expect(resposta).toMatchObject({ confidence: 0.82, validation_status: 'validado', risk_level: 'baixo' })
        expect(JSON.stringify(resposta)).not.toContain('rag-doc-1')
    })

    it('resposta do chat também; mensagens antigas sem esses campos voltam com null', async () => {
        axiosPost.mockResolvedValueOnce(respostaRag('Resposta do chat.', { sources: [{ titulo: 'CPC', artigo: '335', trecho: 'prazo', score: 0.9 }] }))
        const original = (await app.inject({
            method: 'POST', url: '/api/matia/ask', headers: { ...a.userA.auth, 'idempotency-key': novaChave() },
            payload: { question: 'Prazo da contestação?' },
        })).json()
        await Messages.create({ conversations_id: original.conversation_id, role: 'assistant', content: 'Antiga.', metadata: { model: 'x' } } as any)

        const lista = await historico(original.conversation_id)
        const resposta = lista.find((m) => m.id === original.message_id)
        expect(resposta.metadata.sources[0]).toMatchObject({ titulo: 'CPC', artigo: '335' })
        expect(resposta).toMatchObject({ confidence: 0.82, validation_status: 'validado', risk_level: 'baixo' })
        const antiga = lista.find((m) => m.content === 'Antiga.')
        expect(antiga).toMatchObject({ confidence: null, validation_status: null, risk_level: null })
    })
})
