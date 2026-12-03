import type { QueryInterface } from 'sequelize'
import { DataTypes } from 'sequelize'

/** Templates de papel timbrado do usuário (spec 001, data-model.md `document_templates`). */
export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.createTable(
      'document_templates',
      {
        id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
        owner_id: {
          type: DataTypes.UUID,
          allowNull: false,
          references: { model: 'profile', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        name: { type: DataTypes.STRING(100), allowNull: false },
        source: { type: DataTypes.ENUM('upload', 'builder'), allowNull: false },
        storage_key: { type: DataTypes.STRING(500), allowNull: false },
        original_filename: { type: DataTypes.STRING(255), allowNull: true },
        file_size: { type: DataTypes.INTEGER, allowNull: false },
        has_content_marker: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        builder_data: { type: DataTypes.JSONB, allowNull: true },
        logo_storage_key: { type: DataTypes.STRING(500), allowNull: true },
        is_default: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      },
      { transaction }
    )
    await queryInterface.addIndex('document_templates', ['owner_id'], {
      name: 'idx_document_templates_owner_id',
      transaction,
    })
    // No máximo um template padrão por usuário
    await queryInterface.sequelize.query(
      'CREATE UNIQUE INDEX uq_document_templates_owner_default ON document_templates (owner_id) WHERE is_default = true',
      { transaction }
    )
    // Nome único por usuário, sem diferenciar maiúsculas
    await queryInterface.sequelize.query(
      'CREATE UNIQUE INDEX uq_document_templates_owner_name ON document_templates (owner_id, lower(name))',
      { transaction }
    )
  })
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.dropTable('document_templates')
  await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_document_templates_source"')
}
