import type { QueryInterface } from 'sequelize'

/** Spec 004 (data-model.md §Índice): filtro principal do painel, por empresa e data. */
const INDICE = 'idx_rag_operations_company_created'

export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.sequelize.query(
    `CREATE INDEX IF NOT EXISTS ${INDICE} ON rag_operations (company_id, created_at)`
  )
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.sequelize.query(`DROP INDEX IF EXISTS ${INDICE}`)
}
