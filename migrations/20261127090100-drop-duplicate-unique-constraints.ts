import type { QueryInterface } from 'sequelize'

/**
 * Remove as constraints UNIQUE duplicadas que o `sequelize.sync({ alter: true })` criava a cada boot
 * (em produção havia 53 cópias de cada: company_cnpj_key, company_cnpj_key1 … company_cnpj_key52).
 * Mantém a original (sem sufixo numérico), então nenhuma regra de unicidade muda. Cada cópia é um
 * índice a mais atualizado em todo INSERT/UPDATE.
 *
 * Só remove `<original><N>` quando a original existe na mesma tabela.
 */
const ORIGINAIS: Record<string, string[]> = {
  company: ['company_cnpj_key', 'company_code_key', 'company_email_key', 'company_phone_key'],
  profile: ['profile_cpf_key', 'profile_email_key', 'profile_telefone_key'],
  documents_tag: ['documents_tag_name_key'],
}

export async function up(queryInterface: QueryInterface): Promise<void> {
  const sequelize = queryInterface.sequelize
  await sequelize.transaction(async (transaction) => {
    for (const [tabela, originais] of Object.entries(ORIGINAIS)) {
      for (const original of originais) {
        const [rows] = await sequelize.query(
          `SELECT c.conname
             FROM pg_constraint c
             JOIN pg_class t ON t.oid = c.conrelid
            WHERE t.relname = :tabela
              AND c.contype = 'u'
              AND c.conname ~ ('^' || :original || '[0-9]+$')
              AND EXISTS (SELECT 1 FROM pg_constraint o WHERE o.conrelid = c.conrelid AND o.conname = :original)`,
          { replacements: { tabela, original }, transaction }
        )
        for (const { conname } of rows as { conname: string }[]) {
          await sequelize.query(`ALTER TABLE public."${tabela}" DROP CONSTRAINT "${conname}"`, { transaction })
        }
      }
    }
  })
}

export async function down(): Promise<void> {
  // As cópias eram redundantes; não há o que restaurar.
}
