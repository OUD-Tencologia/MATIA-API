import rateLimit from '@fastify/rate-limit'
import fp from 'fastify-plugin'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { RateLimitExceededError } from '../errors/errors.js'

/**
 * Resposta do limite excedido: o @fastify/rate-limit lança o que este builder devolve, e o errorHandler
 * formata no envelope padrão (contracts/api.md A.4), com Retry-After.
 */
export const rateLimitErrorResponse = (_request: FastifyRequest, context: { ttl: number }) =>
  new RateLimitExceededError(context.ttl / 1000)

export interface RateLimitOptions {
  /** Limite geral por cliente a cada minuto (padrão 100; FR-007). */
  globalMax?: number
  /** O servidor confia num proxy (TRUST_PROXY): avisa se uma requisição chegar sem X-Forwarded-For. */
  behindProxy?: boolean
}

/**
 * Rate limit de toda a API (spec 004, research R4). Com fastify-plugin, o limite global e os `config.rateLimit`
 * das rotas valem fora deste plugin (antes ficava encapsulado e não valia em rota nenhuma).
 * O cliente é `request.ip`: com TRUST_PROXY, o endereço que o nginx informa em X-Forwarded-For.
 */
async function rateLimitPluginImpl(fastify: FastifyInstance, opts: RateLimitOptions) {
  await fastify.register(rateLimit, {
    global: true,
    max: opts.globalMax ?? 100,
    timeWindow: '1 minute',
    errorResponseBuilder: rateLimitErrorResponse,
    addHeadersOnExceeding: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
    },
    addHeaders: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
      'retry-after': true,
    },
  })

  // Edge case da spec: proxy confiável configurado, mas a requisição chegou sem o endereço do cliente.
  // Nesse caso todos os clientes parecem um só (o proxy); avisa uma vez por processo.
  if (opts.behindProxy) {
    let avisado = false
    fastify.addHook('onRequest', async (request) => {
      if (!avisado && !request.headers['x-forwarded-for']) {
        avisado = true
        request.log.warn(
          { ip: request.ip },
          '[RateLimit] TRUST_PROXY ligado, mas a requisição chegou sem X-Forwarded-For: o limite vai contar o proxy como cliente'
        )
      }
    })
  }
}

export const rateLimitPlugin = fp(rateLimitPluginImpl, { name: 'matia-rate-limit' })
