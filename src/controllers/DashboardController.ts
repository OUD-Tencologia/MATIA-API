import type { FastifyReply, FastifyRequest } from 'fastify'
import { DashboardService, type DashboardPeriod } from '../services/DashboardService.js'

export interface DashboardQuery {
  period?: DashboardPeriod
  company_id?: string
}

export async function getDashboard(request: FastifyRequest<{ Querystring: DashboardQuery }>, reply: FastifyReply) {
  const user = request.user as { id: string; role: string; empresa_id?: string | null }
  const data = await DashboardService.build(
    { role: user.role, companyId: user.empresa_id ?? null },
    request.query.period ?? '30d',
    request.query.company_id
  )
  return reply.send({ success: true, data })
}
