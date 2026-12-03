import type { QueryInterface } from 'sequelize'

/**
 * Remove as constraints UNIQUE duplicadas que o `sequelize.sync({ alter: true })` criava a cada boot
 * (em produção havia 53 cópias de cada: company_cnpj_key, company_cnpj_key1 … company_cnpj_key52).
 * Cada cópia é um índice a mais atualizado em todo INSERT/UPDATE.
 *
 * Só remove `<nome>_keyN` quando a `<nome>_key` existe na MESMA tabela e cobre as MESMAS colunas —
 * nenhuma regra de unicidade muda. Se a original não existir, mantém a cópia de menor número
 * (renomeada para o nome original) e remove as demais.
 */
export async function up(queryInterface: QueryInterface): Promise<void> {
  const sequelize = queryInterface.sequelize
  await sequelize.transaction(async (transaction) => {
    const [rows] = await sequelize.query(
      `SELECT t.relname AS tabela,
              c.conname,
              substring(c.conname from '^(.*_key)[0-9]+$') AS original,
              (substring(c.conname from '([0-9]+)$'))::int AS n,
              c.conkey::text AS colunas,
              EXISTS (
                SELECT 1 FROM pg_constraint o
                 WHERE o.conrelid = c.conrelid
                   AND o.contype = 'u'
                   AND o.conname = substring(c.conname from '^(.*_key)[0-9]+$')
                   AND o.conkey = c.conkey
              ) AS tem_original
         FROM pg_constraint c
         JOIN pg_class t ON t.oid = c.conrelid
         JOIN pg_namespace ns ON ns.oid = t.relnamespace
        WHERE ns.nspname = 'public'
          AND c.contype = 'u'
          AND c.conname ~ '_key[0-9]+$'
        ORDER BY t.relname, original, n`,
      { transaction }
    )

    type Linha = { tabela: string; conname: string; original: string; n: number; colunas: string; tem_original: boolean }
    const renomeadas = new Set<string>()
    for (const r of rows as Linha[]) {
      const grupo = `${r.tabela}.${r.original}.${r.colunas}`
      if (!r.tem_original && !renomeadas.has(grupo)) {
        // A original sumiu: a primeira cópia vira a original
        renomeadas.add(grupo)
        await sequelize.query(`ALTER TABLE public."${r.tabela}" RENAME CONSTRAINT "${r.conname}" TO "${r.original}"`, {
          transaction,
        })
        continue
      }
      await sequelize.query(`ALTER TABLE public."${r.tabela}" DROP CONSTRAINT "${r.conname}"`, { transaction })
    }
  })
}

export async function down(): Promise<void> {
  // As cópias eram redundantes; não há o que restaurar.
}
