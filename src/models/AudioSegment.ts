import type { Optional } from 'sequelize'
import { DataTypes, Model } from 'sequelize'
import sequelize from '../db.js'

/** Spec 007 — trecho da transcrição, com minutagem e falante (data-model.md, AudioSegment). */
export interface AudioSegmentAttributes {
  id: string
  transcript_id: string
  position: number
  start_ms: number
  end_ms: number | null
  speaker_key: string
  text: string
  inaudible: boolean
}

export type AudioSegmentCreationAttributes = Optional<AudioSegmentAttributes, 'id' | 'end_ms' | 'inaudible'>

class AudioSegment extends Model<AudioSegmentAttributes, AudioSegmentCreationAttributes> implements AudioSegmentAttributes {
  declare id: string
  declare transcript_id: string
  declare position: number
  declare start_ms: number
  declare end_ms: number | null
  declare speaker_key: string
  declare text: string
  declare inaudible: boolean
}

AudioSegment.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    transcript_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'audio_transcripts', key: 'id' }, onDelete: 'CASCADE' },
    position: { type: DataTypes.INTEGER, allowNull: false },
    start_ms: { type: DataTypes.INTEGER, allowNull: false },
    end_ms: { type: DataTypes.INTEGER, allowNull: true },
    speaker_key: { type: DataTypes.STRING(16), allowNull: false },
    text: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    inaudible: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  {
    sequelize,
    tableName: 'audio_segments',
    timestamps: false,
    indexes: [{ name: 'uq_audio_segments_transcript_position', unique: true, fields: ['transcript_id', 'position'] }],
  }
)

export default AudioSegment
