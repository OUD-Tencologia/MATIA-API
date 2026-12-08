/**
 * Spec 003 — registro das operações (data-model.md §1): uma operação por chave, conclusão uma
 * única vez e contadores do perfil contados uma vez (custo pendente não soma zero).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import chatMatiaRoutes from '../src/routes/chatMatiaRoutes.js'
import Profile from '../src/models/profile.js'
import Messages from '../src/models/messages.js'
import RagOperation from '../src/models/RagOperation.js'
import { RagOperationRepository } from '../src/repositories/RagOperationRepository.js'
import { RagOperationService } from '../src/services/rag/RagOperationService.js'
import { extractBilling } from '../src/services/rag/ragMetadata.js'
import { RagCallError } from '../src/services/rag/ragErrors.js'
import { OperationUncertainError } from '../src/errors/errors.js'

let app: FastifyInstance
let a: Actors
let seq = 0

const novaOperacao = (userId: string, companyId: string | null, fingerprint = 'f'.repeat(64)) => ({
    idempotencyKey: `chave-teste-${++seq}-0123456789`,
    kind: 'ask' as const,
    userId,
    companyId,
    conversationId: null,
    fingerprint,
    ragRequest: { question: 'Qual o prazo de contestação?', chat_history: [] },
})

const perfil = async (id: string) => (await Profile.findByPk(id))!.get({ plain: true }) as any

beforeAll(async () => {
    await sequelize.sync({ force: true })
    app = await buildTestApp(chatMatiaRoutes, '/api')
    a = await createActors(app)
})

afterAll(async () => {
    await app.close()
    await sequelize.close()
})

describe('RagOperationRepository', () => {
    it('cria operação e pergunta juntas; a mesma chave não cria uma segunda', async () => {
        const dados = novaOperacao(a.userA.id, a.userA.companyId)
        const op = await RagOperationRepository.createWithUserMessage(dados, 'Qual o prazo de contestação?')
        expect(op).not.toBeNull()
        expect(op!.status).toBe('processing')
        expect(op!.conversation_id).toBeTruthy()
        const pergunta = await Messages.findByPk(op!.user_message_id!)
        expect((pergunta!.get('metadata') as any).operation_id).toBe(op!.id)

        const repetida = await RagOperationRepository.createWithUserMessage(dados, 'Qual o prazo de contestação?')
        expect(repetida).toBeNull()
        expect(await Messages.count({ where: { conversations_id: op!.conversation_id! } })).toBe(1)
    })

    it('a mesma chave em usuários diferentes são operações diferentes', async () => {
        const dados = novaOperacao(a.userA.id, a.userA.companyId)
        expect(await RagOperationRepository.createWithUserMessage(dados, 'pergunta 1')).not.toBeNull()
        expect(await RagOperationRepository.createWithUserMessage({ ...dados, userId: a.userB.id, companyId: a.userB.companyId }, 'pergunta 1')).not.toBeNull()
    })

    // SQLite em memória tem uma conexão só: as duas conclusões rodam em sequência. A garantia contra
    // concorrência real (Postgres) é o UPDATE condicional `WHERE status = 'processing'` testado aqui.
    it('conclusão repetida: uma resposta e um lançamento só', async () => {
        const op = (await RagOperationRepository.createWithUserMessage(novaOperacao(a.userB.id, a.userB.companyId), 'pergunta'))!
        const antes = await perfil(a.userB.id)
        const billing = extractBilling({ metadata: { interaction_id: 9, usage: { llm: { total_tokens: 50 } }, cost: { total: { usd: 0.01, brl: 0.05 } } } })
        const resposta = { conversationId: op.conversation_id!, content: 'resposta', iaModel: 'm', extra: {} }

        const r1 = await RagOperationRepository.completeAsk(op.id, a.userB.id, resposta, billing)
        const r2 = await RagOperationRepository.completeAsk(op.id, a.userB.id, resposta, billing)
        expect(r1).toBeTruthy()
        expect(r2).toBeNull()
        expect([r1, r2].filter(Boolean)).toHaveLength(1)
        expect(await Messages.count({ where: { conversations_id: op.conversation_id!, role: 'assistant' } })).toBe(1)

        const depois = await perfil(a.userB.id)
        expect(Number(depois.total_consultas)).toBe(Number(antes.total_consultas) + 1)
        expect(Number(depois.total_tokens)).toBe(Number(antes.total_tokens) + 50)
        expect(Number(depois.total_custo_brl)).toBeCloseTo(Number(antes.total_custo_brl) + 0.05)
        expect(Number(depois.consultas_custo_pendente)).toBe(Number(antes.consultas_custo_pendente))

        const salva = (await RagOperation.findByPk(op.id))!
        expect(salva.status).toBe('completed')
        expect(salva.rag_interaction_id).toBe('9')
        expect(Number(salva.cost_brl)).toBeCloseTo(0.05)
    })

    it('custo em reais desconhecido: total inalterado e +1 pendente', async () => {
        const op = (await RagOperationRepository.createWithUserMessage(novaOperacao(a.superAdmin.id, null), 'pergunta'))!
        const antes = await perfil(a.superAdmin.id)
        const billing = extractBilling({ metadata: { cost: { total: { usd: 0.01, brl: null, pricing_status: 'deferred' } } } })
        await RagOperationRepository.completeAsk(op.id, a.superAdmin.id, { conversationId: op.conversation_id!, content: 'r', iaModel: 'm', extra: {} }, billing)
        const depois = await perfil(a.superAdmin.id)
        expect(Number(depois.total_custo_brl)).toBeCloseTo(Number(antes.total_custo_brl))
        expect(Number(depois.consultas_custo_pendente)).toBe(Number(antes.consultas_custo_pendente) + 1)
        expect((await RagOperation.findByPk(op.id))!.cost_brl).toBeNull()
    })
})

describe('RagOperationService.begin', () => {
    it('nova → incerta → reenvio retomado uma única vez', async () => {
        const dados = novaOperacao(a.userA.id, a.userA.companyId, 'a'.repeat(64))
        expect(await RagOperationService.begin('ask', a.userA.id, dados.idempotencyKey, dados.fingerprint)).toEqual({ mode: 'new' })
        const op = (await RagOperationRepository.createWithUserMessage(dados, 'p'))!

        await expect(RagOperationService.begin('ask', a.userA.id, dados.idempotencyKey, dados.fingerprint)).rejects.toMatchObject({ code: 'OPERATION_IN_PROGRESS' })
        await expect(RagOperationService.fail(op, new RagCallError(new OperationUncertainError(), 'uncertain', 504))).rejects.toMatchObject({
            code: 'OPERATION_UNCERTAIN',
            details: { operation: { id: op.id, status: 'uncertain' } },
        })

        const r = await RagOperationService.begin('ask', a.userA.id, dados.idempotencyKey, dados.fingerprint)
        expect(r.mode).toBe('resend')
        expect((await RagOperation.findByPk(op.id))!.attempts).toBe(2)
        // outra requisição ao mesmo tempo não retoma de novo
        await expect(RagOperationService.begin('ask', a.userA.id, dados.idempotencyKey, dados.fingerprint)).rejects.toMatchObject({ code: 'OPERATION_IN_PROGRESS' })
    })

    it('mesma chave com conteúdo diferente: 409 IDEMPOTENCY_KEY_CONFLICT', async () => {
        const dados = novaOperacao(a.userA.id, a.userA.companyId, 'b'.repeat(64))
        await RagOperationRepository.createWithUserMessage(dados, 'p')
        await expect(RagOperationService.begin('ask', a.userA.id, dados.idempotencyKey, 'c'.repeat(64))).rejects.toMatchObject({
            statusCode: 409,
            code: 'IDEMPOTENCY_KEY_CONFLICT',
        })
    })

    it('falha definitiva: devolve o mesmo erro sem novo envio', async () => {
        const dados = novaOperacao(a.userA.id, a.userA.companyId, 'd'.repeat(64))
        const op = (await RagOperationRepository.createWithUserMessage(dados, 'p'))!
        const http422 = Object.assign(new Error('422'), { response: { status: 422, data: { detail: 'Peças processuais ainda não são suportadas' } } })
        const { classifyRagError } = await import('../src/services/rag/ragErrors.js')
        await expect(RagOperationService.fail(op, classifyRagError(http422))).rejects.toMatchObject({ code: 'RAG_REQUEST_REJECTED' })
        await expect(RagOperationService.begin('ask', a.userA.id, dados.idempotencyKey, dados.fingerprint)).rejects.toMatchObject({
            statusCode: 422,
            code: 'RAG_REQUEST_REJECTED',
            message: 'Peças processuais ainda não são suportadas',
        })
    })

    it('concluída: replay', async () => {
        const dados = novaOperacao(a.userA.id, a.userA.companyId, 'e'.repeat(64))
        const op = (await RagOperationRepository.createWithUserMessage(dados, 'p'))!
        await RagOperationRepository.completeAsk(op.id, a.userA.id, { conversationId: op.conversation_id!, content: 'r', iaModel: 'm', extra: {} }, extractBilling({}))
        const r = await RagOperationService.begin('ask', a.userA.id, dados.idempotencyKey, dados.fingerprint)
        expect(r.mode).toBe('replay')
    })

    it('processing vencida é retomada como reenvio', async () => {
        const dados = novaOperacao(a.userA.id, a.userA.companyId, '1'.repeat(64))
        const op = (await RagOperationRepository.createWithUserMessage(dados, 'p'))!
        await sequelize.query('UPDATE rag_operations SET updated_at = :data WHERE id = :id', {
            replacements: { data: new Date(Date.now() - 60 * 60 * 1000), id: op.id },
        })
        const r = await RagOperationService.begin('ask', a.userA.id, dados.idempotencyKey, dados.fingerprint)
        expect(r.mode).toBe('resend')
    })
})
