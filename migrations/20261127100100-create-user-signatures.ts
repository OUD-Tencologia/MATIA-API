import type { QueryInterface } from 'sequelize'
import { DataTypes } from 'sequelize'

/** Assinatura do usuário — uma por usuário (spec 001, data-model.md `user_signatures`). */
export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.createTable('user_signatures', {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: false,
      unique: true,
      references: { model: 'profile', key: 'id' },
      onUpdate: 'CASCADE',
      onDelete: 'CASCADE',
    },
    display_name: { type: DataTypes.STRING(120), allowNull: false },
    qualification: { type: DataTypes.STRING(80), allowNull: false },
    oab_number: { type: DataTypes.STRING(10), allowNull: false },
    oab_uf: { type: DataTypes.CHAR(2), allowNull: false },
    city: { type: DataTypes.STRING(80), allowNull: true },
    closing_text: { type: DataTypes.STRING(200), allowNull: true },
    image_storage_key: { type: DataTypes.STRING(500), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  })
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.dropTable('user_signatures')
}
