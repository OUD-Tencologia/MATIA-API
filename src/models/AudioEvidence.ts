import type { Optional } from 'sequelize'
import { DataTypes, Model } from 'sequelize'
import sequelize from '../db.js'

/** Spec 007 — estados do áudio de prova (data-model.md, AudioEvidence.status). */
export const AUDIO_STATUSES = ['na_fila', 'transcrevendo', 'pronto_para_revisao', 'revisado', 'sem_fala', 'falhou'] as const
export type AudioStatus = (typeof AUDIO_STATUSES)[number]

export const AUDIO_STATUS_LABELS: Record<AudioStatus, string> = {
  na_fila: 'Na fila',
  transcrevendo: 'Transcrevendo…',
  pronto_para_revisao: 'Pronto para revisão',
  revisado: 'Revisado',
  sem_fala: 'Sem fala identificada',
  falhou: 'Falhou',
}

/** Motivo da falha da transcrição (data-model.md, AudioEvidence.failure_reason). */
export type AudioFailureReason = 'quota' | 'key' | 'unavailable' | 'not_configured' | 'too_large_for_provider' | 'invalid_audio'

export interface AudioEvidenceAttributes {
  id: string
  owner_id: string
  company_id: string | null
  conversation_id: string
  original_name: string
  mime_type: string
  size_bytes: number
  duration_ms: number
  sha256: string
  storage_key: string
  status: AudioStatus
  failure_reason: AudioFailureReason | null
  failure_message: string | null
  detected_language: string | null
  diarization: boolean | null
  transcribed_by: string | null
  rag_document_local_id: string | null
  reviewed_by: string | null
  review_completed_at: Date | null
  last_reviewed_at: Date | null
  created_at: Date
  updated_at: Date
}

export type AudioEvidenceCreationAttributes = Optional<
  AudioEvidenceAttributes,
  | 'id'
  | 'company_id'
  | 'status'
  | 'failure_reason'
  | 'failure_message'
  | 'detected_language'
  | 'diarization'
  | 'transcribed_by'
  | 'rag_document_local_id'
  | 'reviewed_by'
  | 'review_completed_at'
  | 'last_reviewed_at'
  | 'created_at'
  | 'updated_at'
>

class AudioEvidence extends Model<AudioEvidenceAttributes, AudioEvidenceCreationAttributes> implements AudioEvidenceAttributes {
  declare id: string
  declare owner_id: string
  declare company_id: string | null
  declare conversation_id: string
  declare original_name: string
  declare mime_type: string
  declare size_bytes: number
  declare duration_ms: number
  declare sha256: string
  declare storage_key: string
  declare status: AudioStatus
  declare failure_reason: AudioFailureReason | null
  declare failure_message: string | null
  declare detected_language: string | null
  declare diarization: boolean | null
  declare transcribed_by: string | null
  declare rag_document_local_id: string | null
  declare reviewed_by: string | null
  declare review_completed_at: Date | null
  declare last_reviewed_at: Date | null
  declare created_at: Date
  declare updated_at: Date
}

AudioEvidence.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    owner_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'profile', key: 'id' }, onDelete: 'CASCADE' },
    company_id: { type: DataTypes.UUID, allowNull: true },
    conversation_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'conversation', key: 'id' }, onDelete: 'CASCADE' },
    original_name: { type: DataTypes.TEXT, allowNull: false },
    mime_type: { type: DataTypes.STRING(40), allowNull: false },
    // BIGINT volta como string no Postgres: o getter devolve número (o limite cabe em Number)
    size_bytes: {
      type: DataTypes.BIGINT,
      allowNull: false,
      get() {
        return Number(this.getDataValue('size_bytes'))
      },
    },
    duration_ms: { type: DataTypes.INTEGER, allowNull: false },
    sha256: { type: DataTypes.CHAR(64), allowNull: false },
    storage_key: { type: DataTypes.STRING(500), allowNull: false },
    status: { type: DataTypes.ENUM(...AUDIO_STATUSES), allowNull: false, defaultValue: 'na_fila' },
    failure_reason: { type: DataTypes.STRING(40), allowNull: true },
    failure_message: { type: DataTypes.TEXT, allowNull: true },
    detected_language: { type: DataTypes.STRING(16), allowNull: true },
    diarization: { type: DataTypes.BOOLEAN, allowNull: true },
    transcribed_by: { type: DataTypes.STRING(120), allowNull: true },
    // FK real (documents, SET NULL) só na migration: declarada aqui criaria ciclo com documents.audio_evidence_id
    rag_document_local_id: { type: DataTypes.UUID, allowNull: true },
    reviewed_by: { type: DataTypes.UUID, allowNull: true },
    review_completed_at: { type: DataTypes.DATE, allowNull: true },
    last_reviewed_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'audio_evidences', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' }
)

export default AudioEvidence
