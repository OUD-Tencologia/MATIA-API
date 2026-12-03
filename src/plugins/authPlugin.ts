import fp from 'fastify-plugin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import fastifyJwt from '@fastify/jwt'

/** Token de sessão de verdade: tem id e papel e não é o provisório do 2FA. */
export function isSessionToken(payload: unknown): boolean {
  const p = payload as { id?: unknown; role?: unknown; isPreAuth?: unknown } | null
  return !!p && typeof p.id === 'string' && typeof p.role === 'string' && !p.isPreAuth
}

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
      } catch (err) {
        return reply
          .code(401)
          .send({ message: 'Acesso negado: Token inválido ou expirado.' })
      }
      // O token provisório do login com 2FA não é sessão: só serve para /auth/login/2fa
      if (!isSessionToken(request.user)) {
        return reply
          .code(401)
          .send({ message: 'Acesso negado: Token inválido ou expirado.' })
      }
    }
  )
})
