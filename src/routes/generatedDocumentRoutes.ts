import rateLimit from '@fastify/rate-limit'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { rateLimitErrorResponse } from '../plugins/ratelimit.js'
import { GeneratedDocumentController } from '../controllers/GeneratedDocumentController.js'
import { downloadUrlSchema, generateSchema, listSchema, removeSchema, renameSchema, suggestionSchema } from '../schemas/generatedDocumentSchema.js'

/**
 * Chave do rate limit: o usuário do token (sem verificar — a verificação é do `authenticate`;
 * aqui só agrupa as requisições). Sem token, cai no IP.
 */
export function userRateLimitKey(fastify: FastifyInstance) {
  return (request: FastifyRequest): string => {
    try {
      const token = request.headers.authorization?.replace(/^Bearer\s+/i, '')
      const payload = token ? (fastify.jwt.decode(token) as { id?: string } | null) : null
      if (payload?.id) return `user:${payload.id}`
    } catch {
      // token malformado: usa o IP
    }
    return request.ip
  }
}

const generatedDocumentRoutes = async (fastify: FastifyInstance) => {
  // Limitador próprio deste escopo: o plugin global (plugins/ratelimit.ts) não alcança as rotas
  // por estar encapsulado. Só vale onde a rota declara config.rateLimit.
  if (!fastify.hasDecorator('rateLimit')) {
    await fastify.register(rateLimit, { global: false, errorResponseBuilder: rateLimitErrorResponse })
  }

  fastify.get(
    '/suggestion',
    { schema: suggestionSchema, preHandler: [fastify.authenticate] },
    GeneratedDocumentController.suggestion as any
  )

  fastify.post(
    '/',
    {
      schema: generateSchema,
      preHandler: [fastify.authenticate],
      // 20 gerações por minuto por usuário (research.md R15)
      config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: userRateLimitKey(fastify) } },
    },
    GeneratedDocumentController.generate as any
  )

  fastify.get('/', { schema: listSchema, preHandler: [fastify.authenticate] }, GeneratedDocumentController.list as any)

  fastify.patch('/:id', { schema: renameSchema, preHandler: [fastify.authenticate] }, GeneratedDocumentController.rename as any)

  fastify.delete('/:id', { schema: removeSchema, preHandler: [fastify.authenticate] }, GeneratedDocumentController.remove as any)

  fastify.get(
    '/:id/download-url',
    { schema: downloadUrlSchema, preHandler: [fastify.authenticate] },
    GeneratedDocumentController.downloadUrl as any
  )
}

export default generatedDocumentRoutes
