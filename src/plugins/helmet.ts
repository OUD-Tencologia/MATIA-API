import helmet from '@fastify/helmet'
import fp from 'fastify-plugin'
import type { FastifyInstance } from 'fastify'

/**
 * Cabeçalhos de segurança de toda a API (spec 005, research R5). Com fastify-plugin os hooks do helmet valem
 * fora deste plugin; antes ficavam encapsulados e nenhuma rota recebia os cabeçalhos.
 * A CSP permite o inline da documentação (/docs), que só existe em desenvolvimento.
 */
async function helmetPluginImpl(fastify: FastifyInstance) {
  await fastify.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'"], // Necessário para Swagger UI
        imgSrc: ["'self'", 'data:', 'https:'],
        fontSrc: ["'self'", 'https:', 'data:'],
      },
    },
  })
}

export const helmetPlugin = fp(helmetPluginImpl, { name: 'matia-helmet' })
