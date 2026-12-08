import type { QueryInterface } from 'sequelize'
import { DataTypes } from 'sequelize'

/**
 * Consultas concluídas cujo custo em reais ainda é desconhecido (spec 003, data-model.md §3
 * `profile.consultas_custo_pendente`). `total_custo_brl` soma só custos conhecidos.
 */
export async function up(queryInterface: QueryInterface): Promise<void> {
  const colunas = await queryInterface.describeTable('profile')
  if (!colunas['consultas_custo_pendente']) {
    await queryInterface.addColumn('profile', 'consultas_custo_pendente', {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    })
  }
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.removeColumn('profile', 'consultas_custo_pendente')
}
