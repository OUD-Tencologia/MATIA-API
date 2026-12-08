import type { FastifyInstance } from 'fastify'
import { type DashboardQuery, getDashboard } from '../controllers/DashboardController.js'
import { authorize } from '../middleware/authorize.js'
import { dashboardSchema } from '../schemas/dashboardSchema.js'

/** GET /api/dashboard — painel de uso para ADMIN e SUPER-ADMIN (spec 004, US3). */
export default async function dashboardRoutes(fastify: FastifyInstance) {
  fastify.get<{ Querystring: DashboardQuery }>(
    '/dashboard',
    { schema: dashboardSchema, preHandler: [fastify.authenticate, authorize('ADMIN', 'SUPER-ADMIN')] },
    getDashboard
  )
}
