/**
 * Acesso às operações enviadas ao RAG (spec 003, data-model.md §1).
 * As transições de estado são UPDATEs condicionais: duas requisições concorrentes nunca concluem
 * (nem contam consumo) duas vezes a mesma operação.
 */
import { Op, UniqueConstraintError } from 'sequelize'
import type { Transaction } from 'sequelize'
import RagOperation from '../models/RagOperation.js'
import type { RagOperationKind, RagOperationStatus } from '../models/RagOperation.js'
import Profile from '../models/profile.js'
import sequelize from '../db.js'
import { ChatRepository } from './ChatRepository.js'
import type { AssistantMessageExtra } from './ChatRepository.js'
import type { RagBilling } from '../services/rag/ragMetadata.js'

/** Sinal interno: a transação é desfeita porque a operação já estava concluída. */
class OperacaoJaConcluida extends Error {}

export interface NewOperation {
    idempotencyKey: string
    kind: RagOperationKind
    userId: string
    companyId: string | null
    conversationId: string | null
    fingerprint: string
    ragRequest: Record<string, unknown> | null
}

export interface AssistantAnswer {
    conversationId: string
    content: string
    iaModel: string
    extra: AssistantMessageExtra
}

/** Campos de consumo gravados na operação, a partir da metadata do RAG. */
function camposDeConsumo(b: RagBilling) {
    return {
        rag_interaction_id: b.interactionId,
        usage: b.usage,
        cost: b.cost,
        cost_usd: b.costUsd === null ? null : String(b.costUsd),
        cost_brl: b.costBrl === null ? null : String(b.costBrl),
        pricing_status: b.pricingStatus,
        exchange_status: b.exchangeStatus,
        usage_source: b.usageSource,
    }
}

/** Contadores do perfil: uma vez por operação concluída; custo desconhecido não soma zero. */
async function contarConsumo(userId: string, b: RagBilling, transaction: Transaction) {
    const incrementos: Record<string, number> = { total_consultas: 1 }
    if (b.totalTokens > 0) incrementos['total_tokens'] = b.totalTokens
    if (b.costBrl !== null) incrementos['total_custo_brl'] = b.costBrl
    else incrementos['consultas_custo_pendente'] = 1
    await Profile.increment(incrementos, { where: { id: userId }, transaction })
}

export class RagOperationRepository {
    static async findByKey(userId: string, kind: RagOperationKind, idempotencyKey: string) {
        return RagOperation.findOne({ where: { user_id: userId, kind, idempotency_key: idempotencyKey } })
    }

    static async findById(id: string) {
        return RagOperation.findByPk(id)
    }

    /** Operações das mensagens de uma conversa (para mostrar o estado de cada pergunta). */
    static async findByConversation(conversationId: string) {
        return RagOperation.findAll({ where: { conversation_id: conversationId } })
    }

    /**
     * Cria a operação `processing` e a pergunta do usuário na MESMA transação.
     * Devolve `null` se outra requisição criou a mesma operação ao mesmo tempo (índice único).
     */
    static async createWithUserMessage(nova: NewOperation, question: string) {
        try {
            return await sequelize.transaction(async (transaction) => {
                const op = await RagOperation.create(
                    {
                        idempotency_key: nova.idempotencyKey,
                        kind: nova.kind,
                        user_id: nova.userId,
                        company_id: nova.companyId,
                        conversation_id: nova.conversationId,
                        request_fingerprint: nova.fingerprint,
                        rag_request: nova.ragRequest,
                        status: 'processing',
                    },
                    { transaction }
                )
                const { conversationId, messageId } = await ChatRepository.salvarMensagemTexto(
                    nova.userId,
                    nova.companyId,
                    question,
                    nova.conversationId,
                    { transaction, operationId: op.id }
                )
                await op.update({ conversation_id: conversationId, user_message_id: messageId }, { transaction })
                return op
            })
        } catch (err) {
            if (err instanceof UniqueConstraintError) return null
            throw err
        }
    }

    /** Cria a operação `processing` sem mensagem (upload). `null` se já existir (concorrência). */
    static async create(nova: NewOperation) {
        try {
            return await RagOperation.create({
                idempotency_key: nova.idempotencyKey,
                kind: nova.kind,
                user_id: nova.userId,
                company_id: nova.companyId,
                conversation_id: nova.conversationId,
                request_fingerprint: nova.fingerprint,
                rag_request: nova.ragRequest,
                status: 'processing',
            })
        } catch (err) {
            if (err instanceof UniqueConstraintError) return null
            throw err
        }
    }

    /**
     * Retoma uma operação `retryable`/`uncertain` (ou `processing` vencida) para um novo envio.
     * Devolve false se outra requisição já a retomou.
     */
    static async claimForResend(id: string, de: RagOperationStatus[], vencidaAntesDe?: Date): Promise<boolean> {
        const where: Record<string | symbol, unknown> = { id, status: { [Op.in]: de } }
        if (vencidaAntesDe) where['updated_at'] = { [Op.lt]: vencidaAntesDe }
        const [linhas] = await RagOperation.update(
            {
                status: 'processing',
                attempts: sequelize.literal('attempts + 1') as unknown as number,
                updated_at: new Date(),
                error_code: null,
                error_message: null,
            },
            { where }
        )
        return linhas === 1
    }

    /** Falha da operação em processamento (failed / retryable / uncertain). */
    static async markFailure(
        id: string,
        status: Exclude<RagOperationStatus, 'processing' | 'completed'>,
        erro: { code: string; message: string; ragHttpStatus: number | null }
    ): Promise<boolean> {
        const [linhas] = await RagOperation.update(
            { status, error_code: erro.code, error_message: erro.message, rag_http_status: erro.ragHttpStatus, updated_at: new Date() },
            { where: { id, status: 'processing' } }
        )
        return linhas === 1
    }

    /**
     * Conclusão atômica de uma pergunta: resposta da IA + consumo + contadores, uma única vez.
     * Devolve o id da mensagem criada, ou `null` se a operação já tinha sido concluída por outra
     * requisição (nada é gravado nesse caso).
     */
    static async completeAsk(id: string, userId: string, resposta: AssistantAnswer, billing: RagBilling): Promise<string | null> {
        try {
            return await sequelize.transaction(async (transaction) => {
                const mensagem = await ChatRepository.salvarMensagemIA(
                    resposta.conversationId,
                    resposta.content,
                    resposta.iaModel,
                    { ...resposta.extra, operation_id: id },
                    { transaction }
                )
                const messageId = mensagem.get('id') as string
                const [linhas] = await RagOperation.update(
                    {
                        status: 'completed',
                        completed_at: new Date(),
                        assistant_message_id: messageId,
                        rag_http_status: 200,
                        error_code: null,
                        error_message: null,
                        ...camposDeConsumo(billing),
                    },
                    { where: { id, status: 'processing' }, transaction }
                )
                // Outra requisição concluiu antes: desfaz a mensagem criada aqui
                if (linhas !== 1) throw new OperacaoJaConcluida()
                await contarConsumo(userId, billing, transaction)
                return messageId
            })
        } catch (err) {
            if (err instanceof OperacaoJaConcluida) return null
            throw err
        }
    }

    /** Conclusão atômica de um upload: vincula o documento e conta o consumo de embedding uma vez. */
    static async completeUpload(
        id: string,
        userId: string,
        documentId: string,
        conversationId: string,
        billing: RagBilling,
        transaction: Transaction
    ): Promise<boolean> {
        const [linhas] = await RagOperation.update(
            {
                status: 'completed',
                completed_at: new Date(),
                document_id: documentId,
                conversation_id: conversationId,
                rag_http_status: 200,
                ...camposDeConsumo(billing),
            },
            { where: { id, status: 'processing' }, transaction }
        )
        if (linhas !== 1) return false
        await contarConsumo(userId, billing, transaction)
        return true
    }
}
