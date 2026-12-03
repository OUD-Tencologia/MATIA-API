import type { QueryInterface } from 'sequelize'
import { DataTypes } from 'sequelize'

/** Preferência "não perguntar novamente" ao gerar Word (spec 001, R11). */
export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.addColumn('profile', 'docx_skip_confirmation', {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  })
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.removeColumn('profile', 'docx_skip_confirmation')
}
