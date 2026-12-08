/**
 * Spec 003 — US5 / FR-020, FR-021, FR-030: identidade e isolamento no caminho até o RAG.
 *  - pergunta (chat ou documental) na conversa de outro usuário: 404 sem chamar o RAG
 *  - empresa suspensa: 403 sem chamar o RAG
 *  - rotas genéricas que expunham mensagens/documentos de qualquer dono: removidas (404)
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { axiosPost } = vi.hoisted(() => ({ axiosPost: vi.fn() }))
vi.mock('axios', () => ({ default: { post: axiosPost }, post: axiosPost }))
vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import chatMatiaRoutes from '../src/routes/chatMatiaRoutes.js'
import documentsRoutes from '../src/routes/documentsRoutes.js'
import conversationsRoutes from '../src/routes/conversationRoutes.js'
import LlmConfig from '../src/models/LlmConfig.js'
import Conversation from '../src/models/conversation.js'
import Documents from '../src/models/documents.js'
import ConversationDocuments from '../src/models/conversation_documents.js'

let app: FastifyInstance
let a: Actors
let conversaDeA: string

/** Registra as rotas como no server.ts (o que não estiver registrado responde 404). */
async function montarApp() {
    return buildTestApp(async (f) => {
        await f.register(chatMatiaRoutes)
        await f.register(documentsRoutes, { prefix: '/documents' })
        await f.register(conversationsRoutes, { prefix: '/conversations' })
    }, '/api')
}

beforeAll(async () => {
    await sequelize.sync({ force: true })
    app = await montarApp()
    a = await createActors(app)
    await LlmConfig.create({
        provider: 'gemini', ia: 'gemini', ia_model: 'gemini-test', api_key: 'k', nome: 'Padrão',
        ativo: true, padrao: true, max_tokens: 1000, temperatura: 0.2, limite_custo: 10,
    } as any)
    const conversa = await Conversation.create({ user_id: a.userA.id, company_id: a.userA.companyId, title: 'Conversa da A' } as any)
    conversaDeA = conversa.get('id') as string
    const doc = await Documents.create({
        user_id: a.userA.id, original_name: 'contrato.pdf', storage_path: 'users/a/contrato.pdf', file_type: 'application/pdf',
        file_size: 10, status: 'completo', progress: 100, rag_document_id: 'rag-doc-a',
    } as any)
    await ConversationDocuments.create({ conversation_id: conversaDeA, document_id: doc.get('id') } as any)
})

afterAll(async () => {
    await app.close()
    await sequelize.close()
})

beforeEach(() => {
    axiosPost.mockReset()
})

describe('Pergunta na conversa de outro usuário', () => {
    it('POST /api/matia/ask → 404, sem chamar o RAG', async () => {
        const res = await app.inject({
            method: 'POST', url: '/api/matia/ask', headers: { ...a.userB.auth, 'idempotency-key': 'chave-isolamento-0001' },
            payload: { question: 'Qual o prazo de contestação?', conversation_id: conversaDeA },
        })
        expect(res.statusCode).toBe(404)
        expect(axiosPost).not.toHaveBeenCalled()
        expect(res.body).not.toContain('Conversa da A')
    })

    it('POST /api/documents/ask → 404 (não 403), sem chamar o RAG nem revelar a conversa', async () => {
        const res = await app.inject({
            method: 'POST', url: '/api/documents/ask', headers: { ...a.userB.auth, 'idempotency-key': 'chave-isolamento-0002' },
            payload: { question: 'Resuma o contrato', conversation_id: conversaDeA },
        })
        expect(res.statusCode).toBe(404)
        expect(axiosPost).not.toHaveBeenCalled()
        expect(res.body).not.toContain('contrato.pdf')
    })
})

describe('Upload para a conversa de outro usuário', () => {
    it('POST /api/documents/upload?conversation_id=<de A> por B → 404, sem MinIO nem RAG', async () => {
        const { multipart } = await import('./helpers/multipartBody.js')
        const { minioStore } = await import('./helpers/minioMock.js')
        const antes = minioStore.size
        const corpo = multipart({}, { file: { filename: 'peca.pdf', contentType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 teste') } })
        const res = await app.inject({
            method: 'POST', url: `/api/documents/upload?conversation_id=${conversaDeA}`,
            headers: { ...a.userB.auth, 'idempotency-key': 'chave-isolamento-0005', ...corpo.headers },
            payload: corpo.payload,
        })
        expect(res.statusCode).toBe(404)
        expect(axiosPost).not.toHaveBeenCalled()
        expect(minioStore.size).toBe(antes)
    })
})

describe('Histórico da conversa', () => {
    it('GET /api/conversations/:id/messages de outro usuário → 404', async () => {
        const res = await app.inject({ method: 'GET', url: `/api/conversations/${conversaDeA}/messages`, headers: a.userB.auth })
        expect(res.statusCode).toBe(404)
        expect(res.body).not.toContain('Conversa da A')
    })

    it('o dono lê o próprio histórico', async () => {
        const res = await app.inject({ method: 'GET', url: `/api/conversations/${conversaDeA}/messages`, headers: a.userA.auth })
        expect(res.statusCode).toBe(200)
    })
})

describe('Empresa suspensa', () => {
    it('POST /api/matia/ask → 403', async () => {
        const res = await app.inject({
            method: 'POST', url: '/api/matia/ask', headers: { ...a.suspended.auth, 'idempotency-key': 'chave-isolamento-0003' },
            payload: { question: 'Qual o prazo de contestação?' },
        })
        expect(res.statusCode).toBe(403)
        expect(axiosPost).not.toHaveBeenCalled()
    })

    it('POST /api/documents/ask → 403', async () => {
        const res = await app.inject({
            method: 'POST', url: '/api/documents/ask', headers: { ...a.suspended.auth, 'idempotency-key': 'chave-isolamento-0004' },
            payload: { question: 'Resuma o contrato', conversation_id: conversaDeA },
        })
        expect(res.statusCode).toBe(403)
        expect(axiosPost).not.toHaveBeenCalled()
    })
})

describe('Rotas genéricas removidas (FR-030)', () => {
    it.each([
        ['GET', '/api/documents'],
        ['GET', '/api/documents/qualquer-id'],
        ['PUT', '/api/documents/qualquer-id'],
        ['DELETE', '/api/documents/qualquer-id'],
        ['POST', '/api/documents'],
    ])('%s %s → 404 (CRUD genérico de documentos removido)', async (method, url) => {
        const res = await app.inject({ method: method as any, url, headers: a.userB.auth, payload: method === 'GET' || method === 'DELETE' ? undefined : {} })
        expect(res.statusCode).toBe(404)
    })

    it('arquivos das rotas /api/messages e /api/conversation_documents não existem mais', async () => {
        await expect(import('../src/routes/messagesRoutes.js' as string)).rejects.toThrow()
        await expect(import('../src/routes/conversation_documentsRoutes.js' as string)).rejects.toThrow()
    })

    it('server.ts não registra mais /api/messages nem /api/conversation_documents', async () => {
        const { readFile } = await import('node:fs/promises')
        const fonte = await readFile(new URL('../src/server.ts', import.meta.url), 'utf8')
        expect(fonte).not.toMatch(/prefix: '\/api\/messages'/)
        expect(fonte).not.toMatch(/prefix: '\/api\/conversation_documents'/)
    })
})
