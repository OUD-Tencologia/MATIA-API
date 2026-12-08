import type { Optional } from 'sequelize'
import { DataTypes, Model } from 'sequelize'
import sequelize from '../db.js'

/** Tipo da operação enviada ao RAG (spec 003, data-model.md §1). */
export type RagOperationKind = 'ask' | 'document_ask' | 'upload'

/**
 * processing → completed | failed | retryable | uncertain
 * retryable/uncertain → processing (reenvio manual com a mesma chave)
 */
export type RagOperationStatus = 'processing' | 'completed' | 'failed' | 'retryable' | 'uncertain'

export interface RagOperationAttributes {
  id: string
  idempotency_key: string
  kind: RagOperationKind
  user_id: string
  /** null para SUPER-ADMIN */
  company_id: string | null
  conversation_id: string | null
  request_fingerprint: string
  /** Corpo de negócio congelado enviado ao RAG, sem credenciais (null no upload) */
  rag_request: Record<string, unknown> | null
  status: RagOperationStatus
  attempts: number
  user_message_id: string | null
  assistant_message_id: string | null
  document_id: string | null
  rag_interaction_id: string | null
  usage: Record<string, unknown> | null
  cost: Record<string, unknown> | null
  /** null = desconhecido (nunca convertido em 0) */
  cost_usd: string | null
  /** null = pendente/indisponível (nunca convertido em 0) */
  cost_brl: string | null
  pricing_status: string | null
  exchange_status: string | null
  usage_source: 'metadata' | 'legacy' | null
  error_code: string | null
  error_message: string | null
  rag_http_status: number | null
  created_at: Date
  updated_at: Date
  completed_at: Date | null
}

export type RagOperationCreationAttributes = Optional<
  RagOperationAttributes,
  | 'id'
  | 'company_id'
  | 'conversation_id'
  | 'rag_request'
  | 'status'
  | 'attempts'
  | 'user_message_id'
  | 'assistant_message_id'
  | 'document_id'
  | 'rag_interaction_id'
  | 'usage'
  | 'cost'
  | 'cost_usd'
  | 'cost_brl'
  | 'pricing_status'
  | 'exchange_status'
  | 'usage_source'
  | 'error_code'
  | 'error_message'
  | 'rag_http_status'
  | 'created_at'
  | 'updated_at'
  | 'completed_at'
>

class RagOperation
  extends Model<RagOperationAttributes, RagOperationCreationAttributes>
  implements RagOperationAttributes
{
  declare id: string
  declare idempotency_key: string
  declare kind: RagOperationKind
  declare user_id: string
  declare company_id: string | null
  declare conversation_id: string | null
  declare request_fingerprint: string
  declare rag_request: Record<string, unknown> | null
  declare status: RagOperationStatus
  declare attempts: number
  declare user_message_id: string | null
  declare assistant_message_id: string | null
  declare document_id: string | null
  declare rag_interaction_id: string | null
  declare usage: Record<string, unknown> | null
  declare cost: Record<string, unknown> | null
  declare cost_usd: string | null
  declare cost_brl: string | null
  declare pricing_status: string | null
  declare exchange_status: string | null
  declare usage_source: 'metadata' | 'legacy' | null
  declare error_code: string | null
  declare error_message: string | null
  declare rag_http_status: number | null
  declare created_at: Date
  declare updated_at: Date
  declare completed_at: Date | null
}

RagOperation.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    idempotency_key: { type: DataTypes.STRING(128), allowNull: false },
    kind: { type: DataTypes.ENUM('ask', 'document_ask', 'upload'), allowNull: false },
    user_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'profile', key: 'id' }, onDelete: 'CASCADE' },
    company_id: { type: DataTypes.UUID, allowNull: true, references: { model: 'company', key: 'id' }, onDelete: 'SET NULL' },
    conversation_id: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: 'conversation', key: 'id' },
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
    user_message_id: { type: DataTypes.UUID, allowNull: true, references: { model: 'messages', key: 'id' }, onDelete: 'SET NULL' },
    assistant_message_id: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: 'messages', key: 'id' },
      onDelete: 'SET NULL',
    },
    document_id: { type: DataTypes.UUID, allowNull: true, references: { model: 'documents', key: 'id' }, onDelete: 'SET NULL' },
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
  {
    sequelize,
    tableName: 'rag_operations',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { name: 'uq_rag_operations_user_kind_key', unique: true, fields: ['user_id', 'kind', 'idempotency_key'] },
      { name: 'idx_rag_operations_conversation', fields: ['conversation_id'] },
      { name: 'idx_rag_operations_status_updated', fields: ['status', 'updated_at'] },
    ],
  }
)

export default RagOperation
