import type { QueryInterface } from 'sequelize'
import { DataTypes } from 'sequelize'

/**
 * Operações de pergunta/upload enviadas ao RAG (spec 003, data-model.md §1 `rag_operations`).
 * Uma linha por operação intencional do usuário; garante no máximo uma pergunta, uma resposta e
 * um lançamento de consumo por chave de idempotência.
 */
export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.createTable(
      'rag_operations',
      {
        id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
        idempotency_key: { type: DataTypes.STRING(128), allowNull: false },
        kind: { type: DataTypes.ENUM('ask', 'document_ask', 'upload'), allowNull: false },
        user_id: {
          type: DataTypes.UUID,
          allowNull: false,
          references: { model: 'profile', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        company_id: {
          type: DataTypes.UUID,
          allowNull: true,
          references: { model: 'company', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        conversation_id: {
          type: DataTypes.UUID,
          allowNull: true,
          references: { model: 'conversation', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        request_fingerprint: { type: DataTypes.CHAR(64), allowNull: false },
        rag_request: { type: DataTypes.JSONB, allowNull: true },
        status: {
          type: DataTypes.ENUM('processing', 'completed', 'failed', 'retryable', 'uncertain'),
          allowNull: false,
          defaultValue: 'processing',
        },
        attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
        user_message_id: {
          type: DataTypes.UUID,
          allowNull: true,
          references: { model: 'messages', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        assistant_message_id: {
          type: DataTypes.UUID,
          allowNull: true,
          references: { model: 'messages', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        document_id: {
          type: DataTypes.UUID,
          allowNull: true,
          references: { model: 'documents', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        rag_interaction_id: { type: DataTypes.STRING(128), allowNull: true },
        usage: { type: DataTypes.JSONB, allowNull: true },
        cost: { type: DataTypes.JSONB, allowNull: true },
        cost_usd: { type: DataTypes.DECIMAL(18, 8), allowNull: true },
        cost_brl: { type: DataTypes.DECIMAL(18, 8), allowNull: true },
        pricing_status: { type: DataTypes.STRING(32), allowNull: true },
        exchange_status: { type: DataTypes.STRING(32), allowNull: true },
        usage_source: { type: DataTypes.ENUM('metadata', 'legacy'), allowNull: true },
        error_code: { type: DataTypes.STRING(64), allowNull: true },
        error_message: { type: DataTypes.TEXT, allowNull: true },
        rag_http_status: { type: DataTypes.SMALLINT, allowNull: true },
        created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        completed_at: { type: DataTypes.DATE, allowNull: true },
      },
      { transaction }
    )
    await queryInterface.addIndex('rag_operations', ['user_id', 'kind', 'idempotency_key'], {
      name: 'uq_rag_operations_user_kind_key',
      unique: true,
      transaction,
    })
    await queryInterface.addIndex('rag_operations', ['conversation_id'], {
      name: 'idx_rag_operations_conversation',
      transaction,
    })
    await queryInterface.addIndex('rag_operations', ['status', 'updated_at'], {
      name: 'idx_rag_operations_status_updated',
      transaction,
    })
  })
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.dropTable('rag_operations', { transaction })
    await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_rag_operations_kind"', { transaction })
    await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_rag_operations_status"', { transaction })
    await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_rag_operations_usage_source"', { transaction })
  })
}
