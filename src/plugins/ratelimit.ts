import rateLimit from '@fastify/rate-limit'
import type { FastifyInstance, FastifyRequest } from 'fastify'

/** Corpo da resposta 429 (mesmo formato do errorHandler). */
export const rateLimitErrorResponse = (_request: FastifyRequest, context: { after: string }) => ({
  success: false,
  statusCode: 429,
  error: {
    code: 'ERR_TOO_MANY_REQUESTS',
    message: `Muitas requisições. Tente novamente em ${context.after}`,
    statusCode: 429,
    retryAfter: context.after,
  },
})

export async function rateLimitPlugin(fastify: FastifyInstance) {
  await fastify.register(rateLimit, {
    global: true,
    max: 100,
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
}
