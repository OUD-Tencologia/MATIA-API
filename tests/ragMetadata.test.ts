/**
 * Spec 003 — leitura de uso/custo da resposta do RAG (research R5): null nunca vira zero,
 * metadata atual tem prioridade e o legado só vale quando o campo atual está ausente.
 */
import { describe, expect, it } from 'vitest'
import { extractBilling, numberOrNull, publicCost } from '../src/services/rag/ragMetadata.js'

const custoAtual = {
    llm: { usd: 0.01, brl: null, pricing_status: 'deferred' },
    embedding: { usd: 0, brl: 0, pricing_status: 'priced' },
    total: { usd: 0.01, brl: null, pricing_status: 'deferred' },
    exchange_rate: { usd_brl: null, exchange_status: 'deferred' },
}

describe('extractBilling', () => {
    it('custo em reais nulo continua nulo (pendente), com estados preservados', () => {
        const b = extractBilling({
            answer: 'x',
            metadata: { interaction_id: 42, usage: { llm: { total_tokens: 100 }, embedding: { total_tokens: 20 } }, cost: custoAtual },
        })
        expect(b.interactionId).toBe('42')
        expect(b.costBrl).toBeNull()
        expect(b.costUsd).toBe(0.01)
        expect(b.pricingStatus).toBe('deferred')
        expect(b.exchangeStatus).toBe('deferred')
        expect(b.usageSource).toBe('metadata')
        expect(b.totalTokens).toBe(120)
        expect(b.cost).toEqual(custoAtual)
    })

    it('zero conhecido continua zero', () => {
        const b = extractBilling({ metadata: { cost: { total: { usd: 0, brl: 0, pricing_status: 'priced' } } } })
        expect(b.costBrl).toBe(0)
        expect(b.costUsd).toBe(0)
    })

    it('metadata atual tem prioridade sobre a raiz (legado)', () => {
        const b = extractBilling({
            usage: { llm: { total_tokens: 999 } },
            cost: { total: { brl: 9.99 } },
            metadata: { usage: { llm: { total_tokens: 10 } }, cost: { total: { brl: 0.5 } } },
        })
        expect(b.totalTokens).toBe(10)
        expect(b.costBrl).toBe(0.5)
        expect(b.usageSource).toBe('metadata')
    })

    it('null explícito na metadata NÃO recorre ao legado', () => {
        const b = extractBilling({ cost: { total: { brl: 9.99 } }, metadata: { cost: null } })
        expect(b.costBrl).toBeNull()
        expect(b.cost).toBeNull()
    })

    it('legado só quando o campo atual está ausente', () => {
        const b = extractBilling({ interaction_id: 'abc', usage: { llm: { total_tokens: 7 } }, cost: { total: { brl: 0.02, usd: 0.004 } } })
        expect(b.interactionId).toBe('abc')
        expect(b.totalTokens).toBe(7)
        expect(b.costBrl).toBe(0.02)
        expect(b.usageSource).toBe('legacy')
    })

    it('resposta sem consumo nenhum', () => {
        const b = extractBilling({ answer: 'x' })
        expect(b).toMatchObject({ interactionId: null, usage: null, cost: null, costBrl: null, costUsd: null, usageSource: null, totalTokens: 0 })
        expect(publicCost(b)).toBeNull()
    })

    it('numberOrNull e publicCost', () => {
        expect(numberOrNull('0.5')).toBe(0.5)
        expect(numberOrNull('')).toBeNull()
        expect(numberOrNull('abc')).toBeNull()
        const b = extractBilling({ metadata: { cost: custoAtual } })
        expect(publicCost(b)).toEqual({
            total: { usd: 0.01, brl: null, pricing_status: 'deferred' },
            exchange_rate: { usd_brl: null, exchange_status: 'deferred' },
        })
    })
})
