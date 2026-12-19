import type { Optional } from 'sequelize'
import { DataTypes, Model } from 'sequelize'
import sequelize from '../db.js'

/** Spec 007 — análise jurídica do áudio feita a pedido (data-model.md, AudioAnalysis). */
export type AnalysisStatus = 'gerando' | 'pronta' | 'falhou'

export interface AnalysisFact {
  text: string
  timestamp_ms: number | null
  timestamp_label: string | null
  confirmed: boolean
}

export interface AnalysisResult {
  summary: string
  facts: AnalysisFact[]
  legal_basis: string | null
  legal_basis_insufficient: boolean
  attention_points: string[]
  next_steps: string[]
  disclaimer: string
}

export interface AudioAnalysisAttributes {
  id: string
  audio_id: string
  objective: string | null
  based_on_revision: number
  status: AnalysisStatus
  result: AnalysisResult | null
  failure_message: string | null
  usage: Record<string, unknown> | null
  cost: Record<string, unknown> | null
  created_at: Date
  completed_at: Date | null
}

export type AudioAnalysisCreationAttributes = Optional<
  AudioAnalysisAttributes,
  'id' | 'objective' | 'status' | 'result' | 'failure_message' | 'usage' | 'cost' | 'created_at' | 'completed_at'
>

class AudioAnalysis extends Model<AudioAnalysisAttributes, AudioAnalysisCreationAttributes> implements AudioAnalysisAttributes {
  declare id: string
  declare audio_id: string
  declare objective: string | null
  declare based_on_revision: number
  declare status: AnalysisStatus
  declare result: AnalysisResult | null
  declare failure_message: string | null
  declare usage: Record<string, unknown> | null
  declare cost: Record<string, unknown> | null
  declare created_at: Date
  declare completed_at: Date | null
}

AudioAnalysis.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    audio_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'audio_evidences', key: 'id' }, onDelete: 'CASCADE' },
    objective: { type: DataTypes.TEXT, allowNull: true },
    based_on_revision: { type: DataTypes.INTEGER, allowNull: false },
    status: { type: DataTypes.ENUM('gerando', 'pronta', 'falhou'), allowNull: false, defaultValue: 'gerando' },
    result: { type: DataTypes.JSONB, allowNull: true },
    failure_message: { type: DataTypes.TEXT, allowNull: true },
    usage: { type: DataTypes.JSONB, allowNull: true },
    cost: { type: DataTypes.JSONB, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    completed_at: { type: DataTypes.DATE, allowNull: true },
  },
  { sequelize, tableName: 'audio_analyses', timestamps: true, createdAt: 'created_at', updatedAt: false }
)

export default AudioAnalysis
