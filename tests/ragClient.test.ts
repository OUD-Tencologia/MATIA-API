/**
 * Spec 003 — RagClient (único ponto de chamada ao RAG) e tradução de erros (research R3).
 * Identidade igual no corpo e nos cabeçalhos X-MATIA-*, Idempotency-Key só nos asks, tempos por rota.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { axiosPost } = vi.hoisted(() => ({ axiosPost: vi.fn() }))
vi.mock('axios', () => ({ default: { post: axiosPost }, post: axiosPost }))

import { RagClient } from '../src/services/rag/RagClient.js'
import { classifyRagError, parseRetryAfter, RagCallError, sanitizeDetail } from '../src/services/rag/ragErrors.js'

const ctx = { userId: 'user-1', companyId: 'empresa-1', requestId: 'req-1', idempotencyKey: 'chave-0123456789abcdef' }

function respostaHttp(status: number, detail?: unknown, headers: Record<string, string> = {}) {
    return Object.assign(new Error(`HTTP ${status}`), { response: { status, data: { detail }, headers } })
}

describe('RagClient', () => {
    beforeEach(() => {
        axiosPost.mockReset()
        axiosPost.mockResolvedValue({ data: { answer: 'ok' } })
        process.env['MATIA_RAG_API_KEY'] = 'gateway-secreta'
        process.env['MATIA_RAG_BASE_URL'] = 'http://rag:8001/'
        delete process.env['MATIA_RAG_TIMEOUT_MS']
        delete process.env['MATIA_RAG_DOCUMENT_TIMEOUT_MS']
    })
    afterEach(() => {
        delete process.env['MATIA_RAG_API_KEY']
        delete process.env['MATIA_RAG_BASE_URL']
    })

    it('ask: identidade igual no corpo e nos cabeçalhos, chave de idempotência e timeout de 130 s', async () => {
        await RagClient.ask({ question: 'Qual o prazo?', company_id: 'forjado', user_id: 'forjado' }, ctx, 'chave-provedor')
        const [url, corpo, cfg] = axiosPost.mock.calls[0]!
        expect(url).toBe('http://rag:8001/ask')
        expect(corpo).toMatchObject({ question: 'Qual o prazo?', company_id: 'empresa-1', user_id: 'user-1', client_api_key: 'chave-provedor' })
        expect(cfg.headers).toMatchObject({
            'X-API-Key': 'gateway-secreta',
            'X-MATIA-Company-ID': 'empresa-1',
            'X-MATIA-User-ID': 'user-1',
            'X-Request-ID': 'req-1',
            'Idempotency-Key': 'chave-0123456789abcdef',
        })
        expect(cfg.timeout).toBe(130_000)
        expect(cfg.proxy).toBe(false)
    })

    it('SUPER-ADMIN usa o tenant sintético nos dois lugares', async () => {
        await RagClient.ask({ question: 'x?' }, { ...ctx, companyId: null }, null)
        const [, corpo, cfg] = axiosPost.mock.calls[0]!
        expect(corpo.company_id).toBe('matia-super-admin')
        expect(cfg.headers['X-MATIA-Company-ID']).toBe('matia-super-admin')
        expect(corpo).not.toHaveProperty('client_api_key')
    })

    it('documentsAsk: envia user_id, timeout documental de 910 s', async () => {
        await RagClient.documentsAsk({ question: 'Resuma', document_ids: ['d1'] }, ctx, 'k')
        const [url, corpo, cfg] = axiosPost.mock.calls[0]!
        expect(url).toBe('http://rag:8001/documents/ask')
        expect(corpo).toMatchObject({ user_id: 'user-1', company_id: 'empresa-1', document_ids: ['d1'] })
        expect(cfg.headers['Idempotency-Key']).toBe('chave-0123456789abcdef')
        expect(cfg.timeout).toBe(910_000)
    })

    it('documentsUpload: cabeçalhos de identidade, sem Idempotency-Key', async () => {
        await RagClient.documentsUpload({ buffer: Buffer.from('%PDF-1.4'), filename: 'a.pdf', mimeType: 'application/pdf' }, ctx)
        const [url, , cfg] = axiosPost.mock.calls[0]!
        expect(url).toBe('http://rag:8001/documents/upload')
        expect(cfg.headers['X-MATIA-Company-ID']).toBe('empresa-1')
        expect(cfg.headers['X-MATIA-User-ID']).toBe('user-1')
        expect(cfg.headers).not.toHaveProperty('Idempotency-Key')
        expect(String(cfg.headers['content-type'])).toContain('multipart/form-data; boundary=')
        expect(cfg.timeout).toBe(910_000)
    })

    it('timeouts vêm do ambiente', async () => {
        process.env['MATIA_RAG_TIMEOUT_MS'] = '5000'
        await RagClient.ask({ question: 'x?' }, ctx, null)
        expect(axiosPost.mock.calls[0]![2].timeout).toBe(5000)
    })

    it('erro do RAG vira RagCallError sem expor a chave do gateway', async () => {
        axiosPost.mockRejectedValue(respostaHttp(401, 'invalid api key gateway-secreta'))
        const erro = await RagClient.ask({ question: 'x?' }, ctx, null).catch((e) => e)
        expect(erro).toBeInstanceOf(RagCallError)
        expect(erro.error.message).not.toContain('gateway-secreta')
    })
})

describe('classifyRagError (research R3)', () => {
    const casos: Array<[string, unknown, number, string, string]> = [
        ['400', respostaHttp(400, 'regra'), 422, 'RAG_REQUEST_REJECTED', 'failed'],
        ['401', respostaHttp(401), 502, 'RAG_CONFIGURATION_ERROR', 'failed'],
        ['402', respostaHttp(402), 503, 'PROVIDER_CREDIT_UNAVAILABLE', 'retryable'],
        ['403', respostaHttp(403), 502, 'RAG_CONFIGURATION_ERROR', 'failed'],
        ['404', respostaHttp(404), 502, 'RAG_MODEL_UNAVAILABLE', 'failed'],
        ['409', respostaHttp(409), 409, 'OPERATION_IN_PROGRESS', 'uncertain'],
        ['413', respostaHttp(413, 'Documento com mais de 300 páginas'), 413, 'RAG_BUDGET_EXCEEDED', 'failed'],
        ['415', respostaHttp(415), 415, 'UNSUPPORTED_MEDIA_TYPE', 'failed'],
        ['422', respostaHttp(422, 'Peças processuais ainda não são suportadas'), 422, 'RAG_REQUEST_REJECTED', 'failed'],
        ['429', respostaHttp(429, undefined, { 'retry-after': '30' }), 429, 'RAG_RATE_LIMITED', 'retryable'],
        ['500', respostaHttp(500), 504, 'OPERATION_UNCERTAIN', 'uncertain'],
        ['502', respostaHttp(502), 504, 'OPERATION_UNCERTAIN', 'uncertain'],
        ['503', respostaHttp(503), 503, 'RAG_UNAVAILABLE', 'retryable'],
        ['504', respostaHttp(504), 504, 'OPERATION_UNCERTAIN', 'uncertain'],
        ['timeout', Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }), 504, 'OPERATION_UNCERTAIN', 'uncertain'],
        ['conexão interrompida', Object.assign(new Error('reset'), { code: 'ECONNRESET' }), 504, 'OPERATION_UNCERTAIN', 'uncertain'],
        ['RAG fora do ar', Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }), 503, 'RAG_UNAVAILABLE', 'retryable'],
    ]

    it.each(casos)('%s → HTTP %i %s, operação %s', (_nome, erro, http, code, estado) => {
        const r = classifyRagError(erro)
        expect(r.error.statusCode).toBe(http)
        expect(r.error.code).toBe(code)
        expect(r.operationStatus).toBe(estado)
    })

    it('422 com texto: a mensagem do RAG chega ao usuário', () => {
        expect(classifyRagError(respostaHttp(422, 'Peças processuais ainda não são suportadas')).error.message).toBe(
            'Peças processuais ainda não são suportadas'
        )
    })

    it('422 de validação técnica (lista): mensagem genérica', () => {
        const r = classifyRagError(respostaHttp(422, [{ loc: ['body', 'question'], msg: 'too short' }]))
        expect(r.error.message).toContain('recusado')
    })

    it('429 repassa o Retry-After', () => {
        const r = classifyRagError(respostaHttp(429, undefined, { 'retry-after': '30' }))
        expect(r.error.retryAfterSeconds).toBe(30)
        expect(r.error.details?.['retry_after_seconds']).toBe(30)
    })

    it('sanitizeDetail e parseRetryAfter', () => {
        expect(sanitizeDetail('  a \n b ')).toBe('a b')
        expect(sanitizeDetail({ x: 1 })).toBeNull()
        expect(sanitizeDetail('x'.repeat(600))!.length).toBe(500)
        expect(parseRetryAfter('12')).toBe(12)
        expect(parseRetryAfter(undefined)).toBeUndefined()
        expect(parseRetryAfter(new Date(Date.now() + 10_000).toUTCString())).toBeGreaterThan(0)
    })
})
