/** Spec 004 — US3: índice do painel em rag_operations (company_id, created_at); down remove. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import sequelize from '../helpers/registerAllModels.js'
import { down, up } from '../../migrations/20261209100100-index-rag-operations-dashboard.js'

const indices = async () =>
  ((await sequelize.getQueryInterface().showIndex('rag_operations')) as Array<{ name: string }>).map((i) => i.name)

beforeAll(async () => {
  await sequelize.sync({ force: true })
})
afterAll(async () => {
  await sequelize.sync({ force: true })
})

describe('Migration index-rag-operations-dashboard', () => {
  it('cria o índice, roda de novo sem erro e o down remove', async () => {
    await up(sequelize.getQueryInterface())
    await up(sequelize.getQueryInterface())
    expect(await indices()).toContain('idx_rag_operations_company_created')
    await down(sequelize.getQueryInterface())
    expect(await indices()).not.toContain('idx_rag_operations_company_created')
  })
})
