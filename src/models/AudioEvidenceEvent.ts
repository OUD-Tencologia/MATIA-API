import type { Optional } from 'sequelize'
import { DataTypes, Model } from 'sequelize'
import sequelize from '../db.js'

/** Spec 007 — eventos auditados do áudio (FR-037; data-model.md, AudioEvidenceEvent). */
export const AUDIO_EVENTS = [
  'uploaded',
  'original_downloaded',
  'transcription_retried',
  'review_saved',
  'review_completed',
  'analysis_requested',
  'degravacao_exported',
  'deleted',
] as const
export type AudioEventName = (typeof AUDIO_EVENTS)[number]

export interface AudioEvidenceEventAttributes {
  id: string
  /** Sem FK: o registro de exclusão sobrevive ao áudio (research R11) */
  audio_id: string
  user_id: string
  event: AudioEventName
  /** Só metadados (hash, tamanho, ids); nunca texto da transcrição */
  meta: Record<string, unknown> | null
  at: Date
}

export type AudioEvidenceEventCreationAttributes = Optional<AudioEvidenceEventAttributes, 'id' | 'meta' | 'at'>

class AudioEvidenceEvent
  extends Model<AudioEvidenceEventAttributes, AudioEvidenceEventCreationAttributes>
  implements AudioEvidenceEventAttributes
{
  declare id: string
  declare audio_id: string
  declare user_id: string
  declare event: AudioEventName
  declare meta: Record<string, unknown> | null
  declare at: Date
}

AudioEvidenceEvent.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    audio_id: { type: DataTypes.UUID, allowNull: false },
    user_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'profile', key: 'id' }, onDelete: 'CASCADE' },
    event: { type: DataTypes.STRING(40), allowNull: false },
    meta: { type: DataTypes.JSONB, allowNull: true },
    at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'audio_evidence_events', timestamps: false }
)

export default AudioEvidenceEvent
