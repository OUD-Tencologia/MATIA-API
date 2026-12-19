import type { Transaction } from 'sequelize'
import AudioAnalysis, { type AudioAnalysisCreationAttributes } from '../models/AudioAnalysis.js'

/** Acesso a `audio_analyses` (spec 007). O dono do áudio é validado por quem chama. */
export class AudioAnalysisRepository {
  static create(data: AudioAnalysisCreationAttributes, transaction?: Transaction) {
    return AudioAnalysis.create(data, { transaction })
  }

  static listByAudio(audioId: string) {
    return AudioAnalysis.findAll({ where: { audio_id: audioId }, order: [['created_at', 'DESC']] })
  }

  static findInAudio(id: string, audioId: string) {
    return AudioAnalysis.findOne({ where: { id, audio_id: audioId } })
  }

  static findById(id: string) {
    return AudioAnalysis.findByPk(id)
  }

  static update(id: string, campos: Partial<AudioAnalysisCreationAttributes>) {
    return AudioAnalysis.update(campos, { where: { id } })
  }

  static destroy(id: string, transaction?: Transaction) {
    return AudioAnalysis.destroy({ where: { id }, transaction })
  }
}
