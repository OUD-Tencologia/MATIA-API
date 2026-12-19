import type { Transaction } from 'sequelize'
import AudioEvidenceEvent, { type AudioEventName } from '../models/AudioEvidenceEvent.js'

/** Registro de auditoria do áudio (FR-037). `meta` nunca leva texto da transcrição. */
export class AudioEventRepository {
  static record(audioId: string, userId: string, event: AudioEventName, meta?: Record<string, unknown>, transaction?: Transaction) {
    return AudioEvidenceEvent.create({ audio_id: audioId, user_id: userId, event, meta: meta ?? null }, { transaction })
  }

  static listByAudio(audioId: string) {
    return AudioEvidenceEvent.findAll({ where: { audio_id: audioId }, order: [['at', 'ASC']] })
  }
}
