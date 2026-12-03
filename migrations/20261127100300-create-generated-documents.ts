import type { QueryInterface } from 'sequelize'
import { DataTypes } from 'sequelize'

/** Documentos DOCX gerados a partir do chat (spec 001, data-model.md `generated_documents`). */
export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.createTable(
      'generated_documents',
      {
        id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
        owner_id: {
          type: DataTypes.UUID,
          allowNull: false,
          references: { model: 'profile', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        conversation_id: {
          type: DataTypes.UUID,
          allowNull: false,
          references: { model: 'conversation', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        source_message_id: {
          type: DataTypes.UUID,
          allowNull: true,
          references: { model: 'messages', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        template_id: {
          type: DataTypes.UUID,
          allowNull: true,
          references: { model: 'document_templates', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        template_name_snapshot: { type: DataTypes.STRING(100), allowNull: false },
        title: { type: DataTypes.STRING(120), allowNull: false },
        filename: { type: DataTypes.STRING(90), allowNull: false },
        legal_doc_type: { type: DataTypes.STRING(30), allowNull: true },
        included_signature: { type: DataTypes.BOOLEAN, allowNull: false },
        storage_key: { type: DataTypes.STRING(500), allowNull: false },
        file_size: { type: DataTypes.INTEGER, allowNull: false },
        created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      },
      { transaction }
    )
    await queryInterface.sequelize.query(
      'CREATE INDEX idx_generated_documents_owner_created ON generated_documents (owner_id, created_at DESC)',
      { transaction }
    )
    await queryInterface.addIndex('generated_documents', ['conversation_id'], {
      name: 'idx_generated_documents_conversation',
      transaction,
    })
  })
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.dropTable('generated_documents')
}
