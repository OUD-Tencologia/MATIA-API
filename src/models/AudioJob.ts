import type { Optional } from 'sequelize'
import { DataTypes, Model } from 'sequelize'
import sequelize from '../db.js'

/** Spec 007 — fila de processamento do áudio no próprio banco (research R1; data-model.md, AudioJob). */
export type AudioJobKind = 'transcription' | 'analysis' | 'reindex'
export type AudioJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

/** Máximo de tentativas de um job (data-model.md, AudioJob.attempts). */
export const AUDIO_JOB_MAX_ATTEMPTS = 3

export interface AudioJobProgress {
  window: number
  windows: number
}

export interface AudioJobAttributes {
  id: string
  audio_id: string
  analysis_id: string | null
  kind: AudioJobKind
  status: AudioJobStatus
  attempts: number
  run_after: Date
  locked_until: Date | null
  progress: AudioJobProgress | null
  last_error: string | null
  created_at: Date
  updated_at: Date
}

export type AudioJobCreationAttributes = Optional<
  AudioJobAttributes,
  'id' | 'analysis_id' | 'status' | 'attempts' | 'run_after' | 'locked_until' | 'progress' | 'last_error' | 'created_at' | 'updated_at'
>

class AudioJob extends Model<AudioJobAttributes, AudioJobCreationAttributes> implements AudioJobAttributes {
  declare id: string
  declare audio_id: string
  declare analysis_id: string | null
  declare kind: AudioJobKind
  declare status: AudioJobStatus
  declare attempts: number
  declare run_after: Date
  declare locked_until: Date | null
  declare progress: AudioJobProgress | null
  declare last_error: string | null
  declare created_at: Date
  declare updated_at: Date
}

AudioJob.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    audio_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'audio_evidences', key: 'id' }, onDelete: 'CASCADE' },
    analysis_id: { type: DataTypes.UUID, allowNull: true, references: { model: 'audio_analyses', key: 'id' }, onDelete: 'CASCADE' },
    kind: { type: DataTypes.ENUM('transcription', 'analysis', 'reindex'), allowNull: false },
    status: { type: DataTypes.ENUM('queued', 'running', 'done', 'failed', 'cancelled'), allowNull: false, defaultValue: 'queued' },
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    run_after: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    locked_until: { type: DataTypes.DATE, allowNull: true },
    progress: { type: DataTypes.JSONB, allowNull: true },
    last_error: { type: DataTypes.TEXT, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'audio_jobs', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' }
)

export default AudioJob
