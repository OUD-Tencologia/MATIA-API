import type { Optional } from 'sequelize'
import { DataTypes, Model } from 'sequelize'
import sequelize from '../db.js'

/** Spec 007 — versão da transcrição: automática (imutável) ou revisada (data-model.md, AudioTranscript). */
export type TranscriptKind = 'automatic' | 'revised'

export interface AudioTranscriptAttributes {
  id: string
  audio_id: string
  kind: TranscriptKind
  revision: number
  provider: string | null
  created_at: Date
  updated_at: Date
}

export type AudioTranscriptCreationAttributes = Optional<AudioTranscriptAttributes, 'id' | 'revision' | 'provider' | 'created_at' | 'updated_at'>

class AudioTranscript extends Model<AudioTranscriptAttributes, AudioTranscriptCreationAttributes> implements AudioTranscriptAttributes {
  declare id: string
  declare audio_id: string
  declare kind: TranscriptKind
  declare revision: number
  declare provider: string | null
  declare created_at: Date
  declare updated_at: Date
}

AudioTranscript.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    audio_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'audio_evidences', key: 'id' }, onDelete: 'CASCADE' },
    kind: { type: DataTypes.ENUM('automatic', 'revised'), allowNull: false },
    revision: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    provider: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  {
    sequelize,
    tableName: 'audio_transcripts',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [{ name: 'uq_audio_transcripts_audio_kind', unique: true, fields: ['audio_id', 'kind'] }],
  }
)

export default AudioTranscript
