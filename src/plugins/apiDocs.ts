import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import type { FastifyInstance } from 'fastify'

/**
 * Documentação OpenAPI. O @fastify/swagger é registrado SEMPRE e antes das rotas (coleta os schemas); a
 * interface e o JSON (/docs, /docs/json) só são expostos com API_DOCS_ENABLED=true (spec 005, research R6).
 */
export async function registerApiDocs(fastify: FastifyInstance): Promise<void> {
  const isProduction = process.env['NODE_ENV'] === 'production'
  await fastify.register(swagger, {
    openapi: {
      info: {
        title: 'Matia Legal AI API',
        description:
          'API do MATIA (chat jurídico com IA). As rotas que chamam o motor de IA (POST /matia/ask, /documents/ask e /documents/upload) exigem o cabeçalho Idempotency-Key: a mesma chave identifica a mesma operação em qualquer reenvio.',
        version: '1.0.0',
      },
      servers: [
        {
          url: isProduction
            ? `${(process.env['FRONTEND_URL'] || 'http://192.168.17.16').replace(/\/$/, '')}/api`
            : 'http://localhost:3002',
          description: isProduction ? 'Servidor de Produção (VPS)' : 'Ambiente Local',
        },
      ],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
      security: [{ bearerAuth: [] }],
    },
  })
}

/** Registrar DEPOIS das rotas. Desligada, nada é exposto e /docs e /docs/json respondem 404. */
export async function registerApiDocsUi(fastify: FastifyInstance, enabled: boolean): Promise<void> {
  if (!enabled) return
  await fastify.register(swaggerUi, { routePrefix: '/docs' })
}
