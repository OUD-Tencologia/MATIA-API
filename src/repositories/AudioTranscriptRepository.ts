import type { Transaction } from 'sequelize'
import AudioSegment from '../models/AudioSegment.js'
import AudioSpeaker from '../models/AudioSpeaker.js'
import AudioTranscript, { type TranscriptKind } from '../models/AudioTranscript.js'

/** Trecho como gravado/lido (data-model.md, AudioSegment). */
export interface SegmentData {
  start_ms: number
  end_ms: number | null
  speaker_key: string
  text: string
  inaudible: boolean
}

/** Acesso às versões da transcrição, trechos e falantes (spec 007). O dono é validado por quem chama. */
export class AudioTranscriptRepository {
  static find(audioId: string, kind: TranscriptKind, transaction?: Transaction) {
    return AudioTranscript.findOne({ where: { audio_id: audioId, kind }, transaction })
  }

  static segments(transcriptId: string, transaction?: Transaction) {
    return AudioSegment.findAll({ where: { transcript_id: transcriptId }, order: [['position', 'ASC']], transaction })
  }

  static speakers(audioId: string, transaction?: Transaction) {
    return AudioSpeaker.findAll({ where: { audio_id: audioId }, order: [['speaker_key', 'ASC']], transaction })
  }

  /** Substitui os trechos de uma transcrição (posição = ordem da lista). */
  static async replaceSegments(transcriptId: string, segmentos: SegmentData[], transaction: Transaction): Promise<void> {
    await AudioSegment.destroy({ where: { transcript_id: transcriptId }, transaction })
    if (!segmentos.length) return
    await AudioSegment.bulkCreate(
      segmentos.map((s, position) => ({ transcript_id: transcriptId, position, ...s })),
      { transaction }
    )
  }

  /**
   * Grava (ou regrava) uma versão inteira: cria a linha se faltar e troca os trechos.
   * `revision` só é usado na criação; a revisada incrementa por `bumpRevision`.
   */
  static async upsertVersion(
    audioId: string,
    kind: TranscriptKind,
    segmentos: SegmentData[],
    opts: { provider?: string | null; transaction: Transaction }
  ): Promise<AudioTranscript> {
    let versao = await this.find(audioId, kind, opts.transaction)
    if (!versao) {
      versao = await AudioTranscript.create({ audio_id: audioId, kind, revision: 1, provider: opts.provider ?? null }, { transaction: opts.transaction })
    } else {
      versao.provider = opts.provider ?? versao.provider
      versao.changed('updated_at', true)
      await versao.save({ transaction: opts.transaction })
    }
    await this.replaceSegments(versao.id, segmentos, opts.transaction)
    return versao
  }

  /** Incrementa a revisão se ainda for `expected`; devolve false se outra janela gravou antes (409). */
  static async bumpRevision(transcriptId: string, expected: number, transaction: Transaction): Promise<boolean> {
    const [linhas] = await AudioTranscript.update(
      { revision: expected + 1, updated_at: new Date() },
      { where: { id: transcriptId, revision: expected }, transaction }
    )
    return linhas === 1
  }

  /** Cria os falantes que faltam (rótulo automático "Falante N"); não mexe nos nomes já dados. */
  static async ensureSpeakers(audioId: string, keys: string[], transaction: Transaction): Promise<void> {
    const existentes = new Set((await this.speakers(audioId, transaction)).map((s) => s.speaker_key))
    const novos = [...new Set(keys)].filter((k) => !existentes.has(k))
    if (!novos.length) return
    await AudioSpeaker.bulkCreate(
      novos.map((k) => ({ audio_id: audioId, speaker_key: k, auto_label: autoLabel(k), display_name: null })),
      { transaction }
    )
  }

  static async setDisplayNames(audioId: string, nomes: Array<{ key: string; display_name: string | null }>, transaction: Transaction) {
    for (const n of nomes) {
      await AudioSpeaker.update({ display_name: n.display_name }, { where: { audio_id: audioId, speaker_key: n.key }, transaction })
    }
  }

  /** Remove as versões e os falantes (reprocessamento que substitui tudo). */
  static async clearAll(audioId: string, transaction: Transaction): Promise<void> {
    const versoes = await AudioTranscript.findAll({ where: { audio_id: audioId }, attributes: ['id'], transaction })
    if (versoes.length) await AudioSegment.destroy({ where: { transcript_id: versoes.map((v) => v.id) }, transaction })
    await AudioTranscript.destroy({ where: { audio_id: audioId }, transaction })
    await AudioSpeaker.destroy({ where: { audio_id: audioId }, transaction })
  }
}

/** "S3" → "Falante 3". */
export function autoLabel(key: string): string {
  const n = /^S(\d+)$/.exec(key)?.[1]
  return n ? `Falante ${n}` : key
}
