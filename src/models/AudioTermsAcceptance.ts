import type { Optional } from 'sequelize'
import { DataTypes, Model } from 'sequelize'
import sequelize from '../db.js'

/** Spec 007 — aceite do termo de uso de áudio, uma vez por versão (FR-001a; data-model.md, AudioTermsAcceptance). */
export interface AudioTermsAcceptanceAttributes {
  id: string
  user_id: string
  term_version: string
  accepted_at: Date
  ip: string | null
}

export type AudioTermsAcceptanceCreationAttributes = Optional<AudioTermsAcceptanceAttributes, 'id' | 'accepted_at' | 'ip'>

class AudioTermsAcceptance
  extends Model<AudioTermsAcceptanceAttributes, AudioTermsAcceptanceCreationAttributes>
  implements AudioTermsAcceptanceAttributes
{
  declare id: string
  declare user_id: string
  declare term_version: string
  declare accepted_at: Date
  declare ip: string | null
}

AudioTermsAcceptance.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    user_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'profile', key: 'id' }, onDelete: 'CASCADE' },
    term_version: { type: DataTypes.STRING(40), allowNull: false },
    accepted_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    ip: { type: DataTypes.STRING(64), allowNull: true },
  },
  {
    sequelize,
    tableName: 'audio_terms_acceptances',
    timestamps: false,
    indexes: [{ name: 'uq_audio_terms_user_version', unique: true, fields: ['user_id', 'term_version'] }],
  }
)

export default AudioTermsAcceptance
