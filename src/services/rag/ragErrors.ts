/**
 * Tradução das falhas do RAG (spec 003, research R3 / contracts A.6).
 *
 * Cada falha vira um erro para o usuário (em português, sem detalhe do provedor) e o estado em
 * que a operação deve ficar:
 *   failed    — definitivo; reenviar a mesma operação devolve o mesmo erro sem chamar o RAG
 *   retryable — o RAG recusou antes de começar; o usuário pode tentar de novo (mesma chave)
 *   uncertain — não dá para saber se o RAG processou; "verificar novamente" (mesma chave)
 */
import { ErrorCodes } from '../../errors/errorCodes.js'
import { OperationInProgressError, OperationUncertainError, RagFlowError } from '../../errors/errors.js'

export type FailureStatus = 'failed' | 'retryable' | 'uncertain'

export class RagCallError extends Error {
    constructor(
        public readonly error: RagFlowError,
        public readonly operationStatus: FailureStatus,
        /** status HTTP do RAG; 0 = sem resposta */
        public readonly ragHttpStatus: number
    ) {
        super(error.message)
        this.name = 'RagCallError'
    }
}

/** Erros de rede em que o pedido nem chegou ao RAG: seguro tentar de novo. */
const SEM_CONEXAO = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH'])

const MSG = {
    configuracao:
        'O motor de IA recusou as credenciais ou a identificação da plataforma. Avise o administrador para revisar a configuração.',
    modelo:
        'O modelo de IA configurado não está disponível para a chave cadastrada. Peça ao administrador para revisar a Configuração de LLMs.',
    credito: 'O provedor de IA está sem crédito disponível no momento. Avise o administrador.',
    limite: 'Muitas solicitações ao motor de IA agora. Aguarde um pouco e tente novamente.',
    indisponivel: 'O motor de IA está indisponível no momento. Tente novamente em instantes.',
    recusado: 'O pedido foi recusado pelo motor de IA. Revise a pergunta ou o documento e tente novamente.',
    orcamento: 'O documento ou o pedido passa do limite de processamento do motor de IA (tamanho ou número de páginas).',
    tipo: 'Tipo de arquivo não suportado. Envie PDF, TXT, PNG ou JPEG.',
}

/** `detail` do RAG em texto, limpo e curto; listas/objetos (validação técnica) não vão ao usuário. */
export function sanitizeDetail(detail: unknown): string | null {
    if (typeof detail !== 'string') return null
    const texto = detail.replace(/\s+/g, ' ').trim()
    if (!texto) return null
    return texto.length > 500 ? `${texto.slice(0, 497)}...` : texto
}

/** Retry-After em segundos (número ou data HTTP). */
export function parseRetryAfter(valor: unknown): number | undefined {
    if (valor === undefined || valor === null) return undefined
    const texto = String(Array.isArray(valor) ? valor[0] : valor).trim()
    if (/^\d+$/.test(texto)) return Math.max(1, Number(texto))
    const data = Date.parse(texto)
    if (Number.isNaN(data)) return undefined
    return Math.max(1, Math.ceil((data - Date.now()) / 1000))
}

export function classifyRagError(err: unknown): RagCallError {
    const e = err as {
        response?: { status?: number; data?: { detail?: unknown }; headers?: Record<string, unknown> }
        code?: string
    }
    const status = e.response?.status

    // Sem resposta HTTP
    if (!status) {
        if (e.code && SEM_CONEXAO.has(e.code)) {
            return new RagCallError(new RagFlowError(503, ErrorCodes.RAG_UNAVAILABLE, MSG.indisponivel), 'retryable', 0)
        }
        // timeout, conexão interrompida etc.: o pedido pode ter sido processado
        return new RagCallError(new OperationUncertainError(), 'uncertain', 0)
    }

    const detalhe = sanitizeDetail(e.response?.data?.detail)
    const retryAfterSeconds = parseRetryAfter(e.response?.headers?.['retry-after'])

    switch (status) {
        case 400:
        case 422:
            return new RagCallError(
                new RagFlowError(422, ErrorCodes.RAG_REQUEST_REJECTED, detalhe ?? MSG.recusado),
                'failed',
                status
            )
        case 401:
        case 403:
            return new RagCallError(new RagFlowError(502, ErrorCodes.RAG_CONFIGURATION_ERROR, MSG.configuracao), 'failed', status)
        case 402:
            return new RagCallError(
                new RagFlowError(503, ErrorCodes.PROVIDER_CREDIT_UNAVAILABLE, MSG.credito, { retryAfterSeconds }),
                'retryable',
                status
            )
        case 404:
            return new RagCallError(new RagFlowError(502, ErrorCodes.RAG_MODEL_UNAVAILABLE, MSG.modelo), 'failed', status)
        case 409:
            // Reserva em execução/incerta no RAG (ou corpo diferente para a mesma chave)
            return new RagCallError(new OperationInProgressError(), 'uncertain', status)
        case 413:
            return new RagCallError(new RagFlowError(413, ErrorCodes.RAG_BUDGET_EXCEEDED, detalhe ?? MSG.orcamento), 'failed', status)
        case 415:
            return new RagCallError(new RagFlowError(415, ErrorCodes.UNSUPPORTED_MEDIA_TYPE, MSG.tipo), 'failed', status)
        case 429:
            return new RagCallError(
                new RagFlowError(429, ErrorCodes.RAG_RATE_LIMITED, MSG.limite, { retryAfterSeconds }),
                'retryable',
                status
            )
        case 503:
            return new RagCallError(
                new RagFlowError(503, ErrorCodes.RAG_UNAVAILABLE, MSG.indisponivel, { retryAfterSeconds }),
                'retryable',
                status
            )
        default:
            // 500, 502, 504 e outros: o trabalho pode ter acontecido (e custado)
            return new RagCallError(new OperationUncertainError(), 'uncertain', status)
    }
}
