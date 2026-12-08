import type { QueryInterface } from 'sequelize'
import { up as baselineUp } from './20261127090000-baseline-schema.js'

/**
 * Spec 004 (research R1/R3, data-model.md §Remoção): remove as tabelas dos CRUDs genéricos sem dono, que não
 * têm consumidor nem dados (todas vazias em produção em 2026-12-08), e os tipos ENUM delas.
 * Nenhuma tabela em uso tem chave estrangeira apontando para elas.
 *
 * Rollback: o `down` roda o baseline, que é idempotente (IF NOT EXISTS) e recria só o que faltar.
 */
export const LEGACY_TABLES = [
  // relações primeiro (apontam para documents_tag)
  'document_tag_relation',
  'document_tag_association',
  'documents_tag',
  'documents_analysis',
  'activity_logs',
  'user_activity_logs',
  'user_role',
] as const

export const LEGACY_ENUMS = [
  'enum_activity_logs_action',
  'enum_activity_logs_entity_type',
  'enum_documents_analysis_analysis_type',
  'enum_user_activity_logs_action_type',
  'enum_user_role_role',
] as const

export async function up(queryInterface: QueryInterface): Promise<void> {
  const sequelize = queryInterface.sequelize
  const postgres = sequelize.getDialect() === 'postgres'
  // Sem CASCADE: se algo inesperado depender destas tabelas, a migration falha em vez de apagar junto
  await sequelize.transaction(async (transaction) => {
    for (const tabela of LEGACY_TABLES) {
      await sequelize.query(`DROP TABLE IF EXISTS "${tabela}"`, { transaction })
    }
    if (postgres) {
      for (const tipo of LEGACY_ENUMS) {
        await sequelize.query(`DROP TYPE IF EXISTS public."${tipo}"`, { transaction })
      }
    }
  })
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await baselineUp(queryInterface)
}
