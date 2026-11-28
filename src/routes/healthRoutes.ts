import type { FastifyInstance } from 'fastify'
import sequelize from '../db.js'

/**
 * GET /api/health — usado pelo deploy automático para confirmar que a versão nova subiu.
 * Público e barato: só confirma que o processo responde e que o banco está acessível.
 */
const healthRoutes = async (fastify: FastifyInstance) => {
    fastify.get(
        '/health',
        { schema: { tags: ['Health'], summary: 'Saúde da API (processo + banco)' }, config: { rateLimit: false } },
        async (_request, reply) => {
            try {
                await sequelize.authenticate()
                return { status: 'ok', db: 'ok', version: process.env['APP_VERSION'] ?? 'dev' }
            } catch {
                return reply.status(503).send({ status: 'erro', db: 'indisponível' })
            }
        }
    )
}

export default healthRoutes
