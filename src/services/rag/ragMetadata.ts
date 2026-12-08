/**
 * Leitura de identificador, uso e custo da resposta do RAG (spec 003, research R5).
 *
 * Origem atual: `metadata.interaction_id`, `metadata.usage`, `metadata.cost`.
 * Formato legado (na raiz da resposta) só quando o campo atual está AUSENTE.
 * Um `null` explícito continua `null`: custo desconhecido nunca vira zero.
 */

export interface RagBilling {
    interactionId: string | null
    usage: Record<string, unknown> | null
    cost: Record<string, unknown> | null
    /** null = desconhecido */
    costUsd: number | null
    /** null = pendente/indisponível */
    costBrl: number | null
    pricingStatus: string | null
    exchangeStatus: string | null
    usageSource: 'metadata' | 'legacy' | null
    /** tokens de LLM + embedding (contagem; ausentes somam 0) */
    totalTokens: number
}

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Campo atual (`metadata[campo]`) ou, se ausente, o legado na raiz. */
function campo(data: Obj, metadata: Obj, nome: string): { valor: unknown; origem: 'metadata' | 'legacy' | null } {
    if (nome in metadata) return { valor: metadata[nome], origem: 'metadata' }
    if (nome in data) return { valor: data[nome], origem: 'legacy' }
    return { valor: undefined, origem: null }
}

/** Número ou null; aceita string numérica. Nunca inventa zero. */
export function numberOrNull(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null
    const n = typeof v === 'number' ? v : Number(v)
    return Number.isFinite(n) ? n : null
}

const stringOrNull = (v: unknown): string | null =>
    v === null || v === undefined || v === '' ? null : String(v)

function tokens(usage: Obj | null, categoria: string): number {
    const bloco = usage?.[categoria]
    return isObj(bloco) ? (numberOrNull(bloco['total_tokens']) ?? 0) : 0
}

/** Tokens de uma operação: `usage.llm.total_tokens + usage.embedding.total_tokens` (ausente = 0). */
export function totalTokens(usage: unknown): number {
    const u = isObj(usage) ? usage : null
    return tokens(u, 'llm') + tokens(u, 'embedding')
}

export function extractBilling(resposta: unknown): RagBilling {
    const data: Obj = isObj(resposta) ? resposta : {}
    const metadata: Obj = isObj(data['metadata']) ? (data['metadata'] as Obj) : {}

    const interaction = campo(data, metadata, 'interaction_id')
    const usageCampo = campo(data, metadata, 'usage')
    const costCampo = campo(data, metadata, 'cost')

    const usage = isObj(usageCampo.valor) ? usageCampo.valor : null
    const cost = isObj(costCampo.valor) ? costCampo.valor : null
    const total = isObj(cost?.['total']) ? (cost!['total'] as Obj) : null
    const cambio = isObj(cost?.['exchange_rate']) ? (cost!['exchange_rate'] as Obj) : null

    const origens = [usageCampo.origem, costCampo.origem]
    const usageSource = origens.includes('metadata') ? 'metadata' : origens.includes('legacy') ? 'legacy' : null

    return {
        interactionId: stringOrNull(interaction.valor),
        usage,
        cost,
        costUsd: numberOrNull(total?.['usd']),
        costBrl: numberOrNull(total?.['brl']),
        pricingStatus: stringOrNull(total?.['pricing_status']),
        exchangeStatus: stringOrNull(cambio?.['exchange_status']),
        usageSource,
        totalTokens: totalTokens(usage),
    }
}

/** Bloco `cost` exposto ao navegador (contracts/api.md A.2), com campos anuláveis. */
export function publicCost(b: Pick<RagBilling, 'cost' | 'costUsd' | 'costBrl' | 'pricingStatus' | 'exchangeStatus'>) {
    if (!b.cost && b.costUsd === null && b.costBrl === null) return null
    const cambio = isObj(b.cost?.['exchange_rate']) ? (b.cost!['exchange_rate'] as Obj) : null
    return {
        total: { usd: b.costUsd, brl: b.costBrl, pricing_status: b.pricingStatus },
        exchange_rate: cambio
            ? { usd_brl: numberOrNull(cambio['usd_brl']), exchange_status: b.exchangeStatus }
            : null,
    }
}

/** Confiança, status de validação e nível de risco da resposta (FR-023); ausentes = null. */
export function validationOf(resposta: unknown): {
    confidence: number | null
    validation_status: string | null
    risk_level: string | null
} {
    const data: Obj = isObj(resposta) ? resposta : {}
    return {
        confidence: numberOrNull(data['confidence']),
        validation_status: stringOrNull(data['validation_status']),
        risk_level: stringOrNull(data['risk_level']),
    }
}

/** Consumo gravado numa operação (rag_operations), no formato de `publicCost`. */
export function billingDaOperacao(op: {
    cost: Record<string, unknown> | null
    cost_usd: string | number | null
    cost_brl: string | number | null
    pricing_status: string | null
    exchange_status: string | null
}) {
    return {
        cost: op.cost,
        costUsd: numberOrNull(op.cost_usd),
        costBrl: numberOrNull(op.cost_brl),
        pricingStatus: op.pricing_status,
        exchangeStatus: op.exchange_status,
    }
}
