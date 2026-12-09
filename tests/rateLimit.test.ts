/**
 * Spec 004 — US2 / FR-007 a FR-010: o rate limit vale em toda a API e conta pelo cliente real.
 *  - plugin global com fastify-plugin (antes ficava encapsulado e não valia em rota nenhuma)
 *  - cliente = request.ip; com TRUST_PROXY, o endereço informado pelo nginx (X-Forwarded-For)
 *  - 429 no envelope padrão, em português, com retry_after_seconds e Retry-After (contracts/api.md A.4)
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import fastifyJwt from '@fastify/jwt'
import cookie from '@fastify/cookie'
import sequelize from './helpers/registerAllModels.js'
import { errorHandler } from '../src/middleware/errorHandler.js'
import { rateLimitPlugin } from '../src/plugins/ratelimit.js'
import healthRoutes from '../src/routes/healthRoutes.js'
import loginRoutes from '../src/routes/loginRoutes.js'
import { ErrorCodes } from '../src/errors/errorCodes.js'
import { trustProxyFromEnv } from '../src/config/proxy.js'

const NGINX = '172.18.0.5'
let app: FastifyInstance | undefined

async function montar(opts: { trustProxy?: string; logs?: string[] } = {}) {
    const f = Fastify({
        // Como no server.ts: o valor de TRUST_PROXY passa por trustProxyFromEnv
        trustProxy: trustProxyFromEnv(opts.trustProxy),
        ...(opts.logs
            ? { logger: { level: 'warn', stream: { write: (linha: string) => opts.logs?.push(linha) } } }
            : {}),
    })
    await f.register(fastifyJwt, { secret: 'rate-limit-test' })
    await f.register(cookie, { secret: 'cookie-test' })
    f.setErrorHandler(errorHandler)
    f.decorate('authenticate', async () => {})
    await f.register(rateLimitPlugin, { behindProxy: Boolean(opts.trustProxy) })
    await f.register(healthRoutes, { prefix: '/api' })
    await f.register(loginRoutes, { prefix: '/api/auth' })
    f.get('/api/ping', async () => ({ ok: true }))
    await f.ready()
    app = f
    return f
}

const loginErrado = (f: FastifyInstance, extra: { remoteAddress?: string; headers?: Record<string, string> } = {}) =>
    f.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'ninguem@teste.com', profile_password: 'errada' },
        ...extra,
    })

beforeAll(async () => {
    await sequelize.sync({ force: true })
})

afterEach(async () => {
    await app?.close()
    app = undefined
})

describe('Rate limit global (US2)', () => {
    it('a 6ª tentativa de login do mesmo cliente recebe 429 no envelope padrão (A.4)', async () => {
        const f = await montar()
        for (let i = 0; i < 5; i++) {
            expect((await loginErrado(f, { remoteAddress: '10.0.0.1' })).statusCode).not.toBe(429)
        }
        const res = await loginErrado(f, { remoteAddress: '10.0.0.1' })
        expect(res.statusCode).toBe(429)
        const corpo = res.json()
        expect(corpo.success).toBe(false)
        expect(corpo.error.code).toBe(ErrorCodes.TOO_MANY_REQUESTS)
        expect(corpo.error.statusCode).toBe(429)
        expect(corpo.error.message).toMatch(/^Muitas tentativas\. Tente novamente em \d+ (minuto|minutos|segundo|segundos)\.$/)
        expect(corpo.error.details.retry_after_seconds).toBeGreaterThan(0)
        expect(Number(res.headers['retry-after'])).toBe(corpo.error.details.retry_after_seconds)
    })

    it('outro cliente continua entrando enquanto o primeiro está bloqueado', async () => {
        const f = await montar()
        for (let i = 0; i < 6; i++) await loginErrado(f, { remoteAddress: '10.0.0.1' })
        expect((await loginErrado(f, { remoteAddress: '10.0.0.2' })).statusCode).not.toBe(429)
    })

    it('com TRUST_PROXY=1, o endereço informado pelo nginx decide o cliente', async () => {
        const f = await montar({ trustProxy: '1' })
        for (let i = 0; i < 6; i++) {
            await loginErrado(f, { remoteAddress: NGINX, headers: { 'x-forwarded-for': '200.1.1.1' } })
        }
        const bloqueado = await loginErrado(f, { remoteAddress: NGINX, headers: { 'x-forwarded-for': '200.1.1.1' } })
        expect(bloqueado.statusCode).toBe(429)
        // outro cliente atrás do mesmo nginx não é afetado
        const outro = await loginErrado(f, { remoteAddress: NGINX, headers: { 'x-forwarded-for': '200.2.2.2' } })
        expect(outro.statusCode).not.toBe(429)
    })

    it('com TRUST_PROXY=1, só o último salto conta: um X-Forwarded-For forjado pelo cliente não troca o endereço', async () => {
        const f = await montar({ trustProxy: '1' })
        for (let i = 0; i < 6; i++) {
            await loginErrado(f, { remoteAddress: NGINX, headers: { 'x-forwarded-for': `9.9.9.${i}, 200.1.1.1` } })
        }
        const res = await loginErrado(f, { remoteAddress: NGINX, headers: { 'x-forwarded-for': '1.2.3.4, 200.1.1.1' } })
        expect(res.statusCode).toBe(429)
    })

    it('sem TRUST_PROXY, X-Forwarded-For é ignorado (não dá para trocar de cliente forjando o cabeçalho)', async () => {
        const f = await montar()
        for (let i = 0; i < 6; i++) {
            await loginErrado(f, { remoteAddress: '10.0.0.9', headers: { 'x-forwarded-for': `5.5.5.${i}` } })
        }
        const res = await loginErrado(f, { remoteAddress: '10.0.0.9', headers: { 'x-forwarded-for': '6.6.6.6' } })
        expect(res.statusCode).toBe(429)
    })

    it('GET /api/health fica fora do limite (FR-010)', async () => {
        const f = await montar()
        for (let i = 0; i < 105; i++) {
            const res = await f.inject({ method: 'GET', url: '/api/health', remoteAddress: '10.0.0.3' })
            expect(res.statusCode).not.toBe(429)
        }
    })

    it('limite geral de 100 por minuto numa rota sem limite próprio', async () => {
        const f = await montar()
        const status: number[] = []
        for (let i = 0; i < 101; i++) {
            status.push((await f.inject({ method: 'GET', url: '/api/ping', remoteAddress: '10.0.0.4' })).statusCode)
        }
        expect(status.slice(0, 100).every((s) => s === 200)).toBe(true)
        expect(status[100]).toBe(429)
    })

    it('avisa uma vez no log quando TRUST_PROXY está ligado e o proxy não informa o cliente', async () => {
        const logs: string[] = []
        const f = await montar({ trustProxy: '1', logs })
        await f.inject({ method: 'GET', url: '/api/ping', remoteAddress: NGINX })
        await f.inject({ method: 'GET', url: '/api/ping', remoteAddress: NGINX })
        const avisos = logs.filter((l) => l.includes('X-Forwarded-For'))
        expect(avisos).toHaveLength(1)
    })
})

describe('TRUST_PROXY (config/proxy.ts)', () => {
    it('vazio não confia; número vira saltos; lista vira endereços', async () => {
        const { trustProxyFromEnv } = await import('../src/config/proxy.js')
        expect(trustProxyFromEnv(undefined)).toBe(false)
        expect(trustProxyFromEnv('  ')).toBe(false)
        const umSalto = trustProxyFromEnv('1') as (endereco: string, salto: number) => boolean
        expect(typeof umSalto).toBe('function') // Fastify ≥ 5.12 não aceita contagem numérica (spec 005)
        expect([umSalto('172.18.0.5', 0), umSalto('9.9.9.9', 1)]).toEqual([true, false])
        expect(trustProxyFromEnv('0')).toBe(false)
        expect(trustProxyFromEnv('172.18.0.0/16, 127.0.0.1')).toEqual(['172.18.0.0/16', '127.0.0.1'])
    })
})
