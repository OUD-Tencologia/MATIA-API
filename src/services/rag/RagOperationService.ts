/**
 * Orquestração comum das operações enviadas ao RAG (spec 003, research R1–R3, data-model.md §1).
 *
 *   begin()  → decide se o pedido é NOVO, um REPLAY (já concluído: devolve sem chamar o RAG) ou um
 *              REENVIO (retryable/uncertain: manda ao RAG o MESMO corpo congelado e a mesma chave).
 *   fail()   → grava o estado da falha e devolve o erro para o usuário com a operação anexada.
 *
 * Quem chama (ChatService/DocumentService) confere usuário, empresa ativa e posse da conversa
 * ANTES de begin() — um replay nunca é devolvido a quem não é dono (FR-021).
 */
import type RagOperation from '../../models/RagOperation.js'
import type { RagOperationKind } from '../../models/RagOperation.js'
import { RagOperationRepository } from '../../repositories/RagOperationRepository.js'
import {
    IdempotencyKeyConflictError,
    OperationInProgressError,
    RagFlowError,
} from '../../errors/errors.js'
import type { OperationRef } from '../../errors/errors.js'
import { ErrorCodes } from '../../errors/errorCodes.js'
import type { ErrorCode } from '../../errors/errorCodes.js'
import { ragTimeouts } from '../../config/rag.js'
import { RagCallError } from './ragErrors.js'
import { Logger } from '../../utils/logger.js'

const log = new Logger()

export type BeginResult =
    | { mode: 'new' }
    | { mode: 'replay'; op: RagOperation }
    | { mode: 'resend'; op: RagOperation }

/** Status HTTP de cada código gravado como falha definitiva (para devolver o mesmo erro no reenvio). */
const STATUS_POR_CODIGO: Partial<Record<string, number>> = {
    [ErrorCodes.RAG_REQUEST_REJECTED]: 422,
    [ErrorCodes.RAG_CONFIGURATION_ERROR]: 502,
    [ErrorCodes.RAG_MODEL_UNAVAILABLE]: 502,
    [ErrorCodes.RAG_BUDGET_EXCEEDED]: 413,
    [ErrorCodes.UNSUPPORTED_MEDIA_TYPE]: 415,
}

export function operationRef(op: Pick<RagOperation, 'id' | 'status' | 'conversation_id'>): OperationRef {
    return { id: op.id, status: op.status, conversation_id: op.conversation_id ?? null }
}

/** Prazo depois do qual uma operação `processing` sem resposta é considerada incerta. */
function prazoDaRota(kind: RagOperationKind): number {
    const t = ragTimeouts()
    return (kind === 'ask' ? t.askMs : t.documentMs) + 60_000
}

export const RagOperationService = {
    /**
     * Decide o que fazer com o pedido identificado por (usuário, tipo, chave).
     * Lança 409 IDEMPOTENCY_KEY_CONFLICT (conteúdo diferente), 409 OPERATION_IN_PROGRESS
     * (ainda processando) ou o erro definitivo gravado (operação `failed`).
     */
    async begin(kind: RagOperationKind, userId: string, idempotencyKey: string, fingerprint: string): Promise<BeginResult> {
        const op = await RagOperationRepository.findByKey(userId, kind, idempotencyKey)
        if (!op) return { mode: 'new' }
        return this.decidir(op, fingerprint)
    },

    /** Mesma decisão de begin() para uma operação já carregada (ex.: após corrida no INSERT). */
    async decidir(op: RagOperation, fingerprint: string): Promise<BeginResult> {
        if (op.request_fingerprint !== fingerprint) throw new IdempotencyKeyConflictError(operationRef(op))

        switch (op.status) {
            case 'completed':
                return { mode: 'replay', op }
            case 'failed': {
                const status = STATUS_POR_CODIGO[op.error_code ?? ''] ?? 422
                throw new RagFlowError(status, (op.error_code ?? ErrorCodes.RAG_REQUEST_REJECTED) as ErrorCode, op.error_message ?? 'O pedido foi recusado.', {
                    operation: operationRef(op),
                })
            }
            case 'retryable':
            case 'uncertain': {
                if (await RagOperationRepository.claimForResend(op.id, ['retryable', 'uncertain'])) {
                    await op.reload()
                    return { mode: 'resend', op }
                }
                throw new OperationInProgressError({ ...operationRef(op), status: 'processing' })
            }
            case 'processing': {
                // Sem resposta além do prazo (ex.: processo reiniciado no meio): trata como incerta e reenvia
                const vencidaAntesDe = new Date(Date.now() - prazoDaRota(op.kind))
                if (op.updated_at < vencidaAntesDe && (await RagOperationRepository.claimForResend(op.id, ['processing'], vencidaAntesDe))) {
                    log.warn('[RagOperation] operação vencida retomada', { operationId: op.id })
                    await op.reload()
                    return { mode: 'resend', op }
                }
                throw new OperationInProgressError(operationRef(op))
            }
        }
    },

    /**
     * Registra a falha da chamada ao RAG e devolve o erro para o usuário (com a operação).
     * Erros que não vieram do RagClient (falha interna depois do envio) deixam a operação incerta.
     */
    async fail(op: RagOperation, err: unknown): Promise<never> {
        if (err instanceof RagCallError) {
            await RagOperationRepository.markFailure(op.id, err.operationStatus, {
                code: err.error.code,
                message: err.error.message,
                ragHttpStatus: err.ragHttpStatus,
            })
            if (err.operationStatus !== 'failed') {
                log.warn('[RagOperation] falha do RAG', { operationId: op.id, status: err.operationStatus, ragHttpStatus: err.ragHttpStatus })
            }
            throw err.error.withOperation({ ...operationRef(op), status: err.operationStatus })
        }
        log.error('[RagOperation] falha interna durante a operação', err as Error, { operationId: op.id })
        await RagOperationRepository.markFailure(op.id, 'uncertain', {
            code: ErrorCodes.OPERATION_UNCERTAIN,
            message: 'Falha interna depois do envio ao motor de IA.',
            ragHttpStatus: null,
        })
        throw new RagFlowError(504, ErrorCodes.OPERATION_UNCERTAIN, 'Não foi possível confirmar se a pergunta foi processada. Use "Verificar novamente".', {
            operation: { ...operationRef(op), status: 'uncertain' },
        })
    },
}
