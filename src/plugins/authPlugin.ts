import fp from 'fastify-plugin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import fastifyJwt from '@fastify/jwt'

declare module 'fastify' {
  interface FastifyRequest {
    jwtVerify(): Promise<any>
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (
      request: FastifyRequest,
      reply: FastifyReply
    ) => Promise<void>
  }
}
/**
 * Spec 005 (research R2): só o token de acesso vale nas rotas. O da primeira etapa do 2FA já falha na
 * assinatura (chave derivada); esta checagem cobre o formato antigo ({ isPreAuth }) e qualquer `typ` novo.
 */
export function isAccessTokenPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false
  const p = payload as { isPreAuth?: unknown; typ?: unknown }
  if (p.isPreAuth) return false
  return p.typ === undefined || p.typ === 'access'
}

export default fp(async (fastify: FastifyInstance) => {
  const SECRET_KEY = process.env.JWT_SECRET

  if (!SECRET_KEY) {
    throw new Error('JWT_SECRET não está definido. Verifique seu arquivo .env.')
  }
  fastify.register(fastifyJwt, {
    secret: SECRET_KEY,
  })

  fastify.decorate(
    'authenticate',
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        await request.jwtVerify()
        if (!isAccessTokenPayload(request.user)) throw new Error('não é token de acesso')
      } catch (err) {
        reply
          .code(401)
          .send({ message: 'Acesso negado: Token inválido ou expirado.' })
      }
    }
  )
})
