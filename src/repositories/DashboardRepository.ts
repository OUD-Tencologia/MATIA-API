import { Op, type WhereOptions } from 'sequelize'
import RagOperation, { type RagOperationAttributes, type RagOperationKind } from '../models/RagOperation.js'
import Profile from '../models/profile.js'

/** Colunas mínimas de uma operação concluída (spec 004, research R6). Nunca pergunta nem resposta. */
export interface DashboardOperationRow {
  id: string
  user_id: string
  kind: RagOperationKind
  created_at: Date
  cost_brl: number | null
  usage: unknown
}

export const DashboardRepository = {
  /** Operações `completed` em [from, to), de uma empresa ou de todas (companyId = undefined). */
  async completedOperations(from: Date, to: Date, companyId?: string): Promise<DashboardOperationRow[]> {
    const where: WhereOptions<RagOperationAttributes> = {
      status: 'completed',
      created_at: { [Op.gte]: from, [Op.lt]: to },
      ...(companyId ? { company_id: companyId } : {}),
    }
    const linhas = await RagOperation.findAll({
      where,
      attributes: ['id', 'user_id', 'kind', 'created_at', 'cost_brl', 'usage'],
      raw: true,
    })
    return linhas.map((l) => ({
      id: l.id,
      user_id: l.user_id,
      kind: l.kind,
      created_at: new Date(l.created_at),
      // null = custo pendente; nunca vira 0
      cost_brl: l.cost_brl === null || l.cost_brl === undefined ? null : Number(l.cost_brl),
      // no SQLite dos testes o JSON pode vir como texto
      usage: typeof l.usage === 'string' ? safeParse(l.usage) : l.usage,
    }))
  },

  /** Nomes dos usuários (id → nome). */
  async userNames(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map()
    const perfis = await Profile.findAll({ where: { id: ids }, attributes: ['id', 'nome'], raw: true })
    return new Map(perfis.map((p) => [String(p.id), String(p.nome)]))
  },
}

function safeParse(texto: string): unknown {
  try {
    return JSON.parse(texto)
  } catch {
    return null
  }
}
