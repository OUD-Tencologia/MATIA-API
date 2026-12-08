/**
 * Fluxo comum das perguntas ao RAG (chat e documental) — spec 003, US1.
 *
 *   1. begin(): replay (já concluída) | reenvio (mesmo corpo congelado) | nova
 *   2. nova: monta o corpo (com o histórico ANTES de salvar a pergunta) e grava operação + pergunta
 *   3. chama o RAG com a mesma Idempotency-Key; falha → estado da operação + erro para a tela
 *
 * Quem chama já conferiu empresa ativa e posse da conversa, e depois conclui a operação
 * (`RagOperationRepository.completeAsk`) ou, numa falha interna, chama `failAfterCall`.
 */
import type RagOperation from '../../models/RagOperation.js'
import type { LlmConfigAttributes } from '../../models/LlmConfig.js'
import { LlmConfigRepository } from '../../repositories/LlmConfigRepository.js'
import { RagOperationRepository } from '../../repositories/RagOperationRepository.js'
import { AiConfigMissingError } from '../../errors/errors.js'
import { RagOperationService } from './RagOperationService.js'
import type { RagCallContext, RagJson } from './RagClient.js'

type AskKind = 'ask' | 'document_ask'

export interface AskFlowParams {
    kind: AskKind
    userId: string
    companyId: string | null
    idempotencyKey: string
    requestId?: string
    question: string
    /** conversa informada pelo navegador (já conferida como do usuário) ou null para nova */
    conversationId: string | null
    fingerprint: string
    /** Campos do pedido do navegador além da pergunta (gravados na pergunta para o reenvio) */
    clientRequest: Record<string, unknown>
    /** Corpo de negócio para o RAG (sem identidade nem credencial). Só é chamado em operação nova. */
    buildBody: (config: LlmConfigAttributes) => Promise<Record<string, unknown>>
    call: (corpo: Record<string, unknown>, ctx: RagCallContext, clientApiKey: string | null) => Promise<RagJson>
}

export type AskFlowResult =
    | { mode: 'replay'; op: RagOperation }
    | { mode: 'answered'; op: RagOperation; data: RagJson; body: Record<string, unknown> }

async function configPadrao(): Promise<LlmConfigAttributes> {
    const config = await LlmConfigRepository.findPadrao()
    if (!config) throw new AiConfigMissingError()
    return config as unknown as LlmConfigAttributes
}

export async function runAskFlow(p: AskFlowParams): Promise<AskFlowResult> {
    let inicio = await RagOperationService.begin(p.kind, p.userId, p.idempotencyKey, p.fingerprint)
    if (inicio.mode === 'replay') return { mode: 'replay', op: inicio.op }

    // A credencial vem sempre da configuração atual (o RAG aceita troca de credencial no replay)
    const config = await configPadrao()

    let op: RagOperation
    let corpo: Record<string, unknown>
    if (inicio.mode === 'new') {
        corpo = await p.buildBody(config)
        const criada = await RagOperationRepository.createWithUserMessage(
            {
                idempotencyKey: p.idempotencyKey,
                kind: p.kind,
                userId: p.userId,
                companyId: p.companyId,
                conversationId: p.conversationId,
                fingerprint: p.fingerprint,
                ragRequest: corpo,
                clientRequest: p.clientRequest,
            },
            p.question
        )
        if (criada) {
            op = criada
        } else {
            // Outra requisição com a mesma chave criou a operação ao mesmo tempo
            const existente = await RagOperationRepository.findByKey(p.userId, p.kind, p.idempotencyKey)
            if (!existente) throw new Error('Operação concorrente não encontrada após conflito de chave.')
            inicio = await RagOperationService.decidir(existente, p.fingerprint)
            if (inicio.mode === 'replay') return { mode: 'replay', op: inicio.op }
            if (inicio.mode !== 'resend') throw new Error('Estado inesperado da operação concorrente.')
            op = inicio.op
            corpo = op.rag_request ?? {}
        }
    } else {
        op = inicio.op
        corpo = op.rag_request ?? {}
    }

    const ctx: RagCallContext = {
        userId: p.userId,
        companyId: p.companyId,
        requestId: p.requestId,
        idempotencyKey: p.idempotencyKey,
    }
    let data: RagJson
    try {
        data = await p.call(corpo, ctx, config.api_key ?? null)
    } catch (err) {
        return RagOperationService.fail(op, err)
    }
    return { mode: 'answered', op, data, body: corpo }
}

/** Falha interna depois de o RAG responder (ex.: banco fora): a operação fica incerta. */
export function failAfterCall(op: RagOperation, err: unknown): Promise<never> {
    return RagOperationService.fail(op, err)
}
