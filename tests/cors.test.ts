/**
 * Spec 004 — US4 / A.5: as origens do CORS vêm só de CORS_ORIGINS. As antigas, fixas no código, saem.
 * Cabeçalhos iguais aos da spec 003 (Idempotency-Key permitido, Retry-After exposto).
 */
import { describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import { corsOptions, parseCorsOrigins } from '../src/config/cors.js'

async function preflight(origem: string, valor: string | undefined, warn = vi.fn()) {
    const f = Fastify()
    await f.register(cors, corsOptions(valor, { warn }))
    f.post('/api/matia/ask', async () => ({}))
    f.get('/api/ping', async () => ({ ok: true }))
    const opcoes = await f.inject({
        method: 'OPTIONS',
        url: '/api/matia/ask',
        headers: {
            origin: origem,
            'access-control-request-method': 'POST',
            'access-control-request-headers': 'content-type,authorization,idempotency-key',
        },
    })
    const simples = await f.inject({ method: 'GET', url: '/api/ping', headers: { origin: origem } })
    await f.close()
    return { opcoes, simples, warn }
}

const PROD = 'https://192.168.17.16'

describe('CORS (US4)', () => {
    it('(a) origem configurada recebe allow-origin, Idempotency-Key permitido e Retry-After exposto', async () => {
        const { opcoes, simples } = await preflight(PROD, PROD)
        expect(opcoes.statusCode).toBe(204)
        expect(opcoes.headers['access-control-allow-origin']).toBe(PROD)
        expect(opcoes.headers['access-control-allow-credentials']).toBe('true')
        expect(String(opcoes.headers['access-control-allow-headers']).toLowerCase()).toContain('idempotency-key')
        expect(simples.headers['access-control-allow-origin']).toBe(PROD)
        expect(String(simples.headers['access-control-expose-headers'])).toContain('Retry-After')
    })

    it('(b) as origens antes fixas no código não recebem allow-origin', async () => {
        for (const antiga of ['http://localhost:4200', 'https://matia-legal-ai.vercel.app', 'https://www.matia.com.br', 'http://192.168.17.16']) {
            const { opcoes, simples } = await preflight(antiga, PROD)
            expect(opcoes.headers['access-control-allow-origin'], antiga).toBeUndefined()
            expect(simples.headers['access-control-allow-origin'], antiga).toBeUndefined()
        }
    })

    it('(c) várias origens separadas por vírgula, com espaços e barra final', async () => {
        const valor = ` ${PROD}/ , http://localhost:4200 ,,`
        expect(parseCorsOrigins(valor)).toEqual([PROD, 'http://localhost:4200'])
        expect((await preflight('http://localhost:4200', valor)).opcoes.headers['access-control-allow-origin']).toBe('http://localhost:4200')
        expect((await preflight(PROD, valor)).opcoes.headers['access-control-allow-origin']).toBe(PROD)
        expect((await preflight('http://localhost:5173', valor)).opcoes.headers['access-control-allow-origin']).toBeUndefined()
    })

    it('(d) sem CORS_ORIGINS nenhuma origem cruzada é aceita e há um aviso no log', async () => {
        for (const valor of [undefined, '', '  ']) {
            const { opcoes, simples, warn } = await preflight('http://localhost:4200', valor)
            expect(opcoes.headers['access-control-allow-origin']).toBeUndefined()
            expect(simples.headers['access-control-allow-origin']).toBeUndefined()
            expect(warn).toHaveBeenCalledTimes(1)
            expect(String(warn.mock.calls[0]?.[0])).toContain('CORS_ORIGINS')
        }
    })

    it('com origens configuradas não avisa', async () => {
        expect((await preflight(PROD, PROD)).warn).not.toHaveBeenCalled()
    })
})
