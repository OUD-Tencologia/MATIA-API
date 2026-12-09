/**
 * Spec 005 — app de teste com o authPlugin REAL (segredo de process.env.JWT_SECRET, definido no
 * vitest.config.ts), cookies e o errorHandler real. Diferente de buildTestApp (authTokens.ts), que
 * decora um `authenticate` próprio: aqui os testes exercitam a verificação de token de produção.
 */
import Fastify from 'fastify'
import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import authPlugin from '../../src/plugins/authPlugin.js'
import { errorHandler } from '../../src/middleware/errorHandler.js'
import Profile from '../../src/models/profile.js'

export async function buildAuthApp(routes: Array<[FastifyPluginAsync | FastifyPluginAsync<any>, string]>): Promise<FastifyInstance> {
  const app = Fastify()
  await app.register(cookie, { secret: 'test-cookie-secret' })
  app.setErrorHandler(errorHandler)
  await app.register(authPlugin)
  app.decorate('requireSuperAdmin', async (request: FastifyRequest, reply: FastifyReply) => {
    if ((request.user as { role?: string } | undefined)?.role !== 'SUPER-ADMIN') {
      return reply.code(403).send({ success: false, message: 'Forbidden' })
    }
  })
  for (const [plugin, prefix] of routes) await app.register(plugin as FastifyPluginAsync, { prefix })
  await app.ready()
  return app
}

/** Ajusta campos do perfil direto no banco (status, 2FA, papel), sem passar pelas regras do service. */
export async function setProfile(id: string, campos: Record<string, unknown>): Promise<void> {
  await Profile.unscoped().update(campos as any, { where: { id } })
}

/** Lê o perfil com os campos ocultos (refresh_token, password_reset_token). */
export async function readProfile(id: string): Promise<Record<string, any>> {
  const p = await Profile.unscoped().findByPk(id)
  return p!.get({ plain: true }) as Record<string, any>
}

/** Valor do cookie refreshToken de uma resposta de app.inject. */
export function refreshCookie(res: { cookies: Array<{ name: string; value: string }> }): string | undefined {
  return res.cookies.find((c) => c.name === 'refreshToken')?.value
}
