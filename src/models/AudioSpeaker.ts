import type { Optional } from 'sequelize'
import { DataTypes, Model } from 'sequelize'
import sequelize from '../db.js'

/** Spec 007 — falante identificado no áudio; o nome dado na revisão vale para todos os trechos (data-model.md, AudioSpeaker). */
export interface AudioSpeakerAttributes {
  audio_id: string
  speaker_key: string
  auto_label: string
  display_name: string | null
}

export type AudioSpeakerCreationAttributes = Optional<AudioSpeakerAttributes, 'display_name'>

class AudioSpeaker extends Model<AudioSpeakerAttributes, AudioSpeakerCreationAttributes> implements AudioSpeakerAttributes {
  declare audio_id: string
  declare speaker_key: string
  declare auto_label: string
  declare display_name: string | null
}

AudioSpeaker.init(
  {
    audio_id: {
      type: DataTypes.UUID,
      primaryKey: true,
      allowNull: false,
      references: { model: 'audio_evidences', key: 'id' },
      onDelete: 'CASCADE',
    },
    speaker_key: { type: DataTypes.STRING(16), primaryKey: true, allowNull: false },
    auto_label: { type: DataTypes.STRING(40), allowNull: false },
    display_name: { type: DataTypes.STRING(80), allowNull: true },
  },
  { sequelize, tableName: 'audio_speakers', timestamps: false }
)

export default AudioSpeaker
