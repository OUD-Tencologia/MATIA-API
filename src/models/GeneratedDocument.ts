import type { Optional } from 'sequelize'
import { DataTypes, Model } from 'sequelize'
import sequelize from '../db.js'

export interface GeneratedDocumentAttributes {
  id: string
  owner_id: string
  conversation_id: string
  source_message_id: string | null
  /** null = Modelo MATIA (ou template excluído depois) */
  template_id: string | null
  template_name_snapshot: string
  title: string
  filename: string
  legal_doc_type: string | null
  included_signature: boolean
  storage_key: string
  file_size: number
  /** Spec 007: degravação exportada deste áudio (null = peça comum ou áudio excluído) */
  audio_evidence_id: string | null
  created_at: Date
  updated_at: Date
}

export type GeneratedDocumentCreationAttributes = Optional<
  GeneratedDocumentAttributes,
  'id' | 'source_message_id' | 'template_id' | 'legal_doc_type' | 'audio_evidence_id' | 'created_at' | 'updated_at'
>

class GeneratedDocument
  extends Model<GeneratedDocumentAttributes, GeneratedDocumentCreationAttributes>
  implements GeneratedDocumentAttributes
{
  declare id: string
  declare owner_id: string
  declare conversation_id: string
  declare source_message_id: string | null
  declare template_id: string | null
  declare template_name_snapshot: string
  declare title: string
  declare filename: string
  declare legal_doc_type: string | null
  declare included_signature: boolean
  declare storage_key: string
  declare file_size: number
  declare audio_evidence_id: string | null
  declare created_at: Date
  declare updated_at: Date
}

GeneratedDocument.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    owner_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'profile', key: 'id' }, onDelete: 'CASCADE' },
    conversation_id: {
      type: DataTypes.UUID,
      allowNull: false,
      references: { model: 'conversation', key: 'id' },
      onDelete: 'CASCADE',
    },
    source_message_id: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: 'messages', key: 'id' },
      onDelete: 'SET NULL',
    },
    template_id: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: 'document_templates', key: 'id' },
      onDelete: 'SET NULL',
    },
    template_name_snapshot: { type: DataTypes.STRING(100), allowNull: false },
    title: { type: DataTypes.STRING(120), allowNull: false },
    filename: { type: DataTypes.STRING(90), allowNull: false },
    legal_doc_type: { type: DataTypes.STRING(30), allowNull: true },
    included_signature: { type: DataTypes.BOOLEAN, allowNull: false },
    storage_key: { type: DataTypes.STRING(500), allowNull: false },
    file_size: { type: DataTypes.INTEGER, allowNull: false },
    audio_evidence_id: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: 'audio_evidences', key: 'id' },
      onDelete: 'SET NULL',
    },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'generated_documents', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' }
)

export default GeneratedDocument
