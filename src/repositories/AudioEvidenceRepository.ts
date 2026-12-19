import { Op, col, fn, where as sqlWhere, type Transaction, type WhereOptions } from 'sequelize'
import AudioEvidence, { type AudioEvidenceCreationAttributes, type AudioStatus } from '../models/AudioEvidence.js'
import AudioAnalysis from '../models/AudioAnalysis.js'
import AudioJob from '../models/AudioJob.js'
import AudioSegment from '../models/AudioSegment.js'
import AudioSpeaker from '../models/AudioSpeaker.js'
import AudioTranscript from '../models/AudioTranscript.js'
import Conversation from '../models/conversation.js'
import ConversationDocuments from '../models/conversation_documents.js'
import Documents from '../models/documents.js'

/**
 * Acesso a `audio_evidences` (spec 007). Toda busca para o usuário filtra pelo dono (Princípio III):
 * áudio de outro usuário — inclusive para ADMIN/SUPER-ADMIN — simplesmente não é encontrado.
 */
export interface AudioListFilters {
  /** um status ou 'pending' (na fila, transcrevendo ou com análise em andamento) */
  status?: AudioStatus | 'pending'
  conversationId?: string
  q?: string
  page: number
  perPage: number
}

export class AudioEvidenceRepository {
  static create(data: AudioEvidenceCreationAttributes, transaction?: Transaction) {
    return AudioEvidence.create(data, { transaction })
  }

  static findOwned(id: string, ownerId: string, transaction?: Transaction) {
    return AudioEvidence.findOne({ where: { id, owner_id: ownerId }, transaction })
  }

  /** Sem filtro de dono: só para o worker, que recebe o id de um job já criado pelo dono. */
  static findById(id: string, transaction?: Transaction) {
    return AudioEvidence.findByPk(id, { transaction })
  }

  /** Áudio do mesmo dono com o mesmo hash (regra de duplicata, FR-006); o da conversa informada vem primeiro. */
  static async findByHash(ownerId: string, sha256: string, conversationId: string) {
    const iguais = await AudioEvidence.findAll({ where: { owner_id: ownerId, sha256 }, order: [['created_at', 'ASC']] })
    return {
      sameConversation: iguais.find((a) => a.conversation_id === conversationId) ?? null,
      otherConversation: iguais.find((a) => a.conversation_id !== conversationId) ?? null,
    }
  }

  /** Áudio do dono com o mesmo hash em qualquer conversa (envio que cria conversa nova). */
  static findAnyByHash(ownerId: string, sha256: string) {
    return AudioEvidence.findOne({ where: { owner_id: ownerId, sha256 }, order: [['created_at', 'ASC']] })
  }

  static async listOwned(ownerId: string, f: AudioListFilters) {
    const cond: WhereOptions[] = [{ owner_id: ownerId }]
    if (f.conversationId) cond.push({ conversation_id: f.conversationId })
    if (f.status === 'pending') {
      const comAnaliseGerando = await AudioAnalysis.findAll({
        attributes: ['audio_id'],
        where: { status: 'gerando' },
        include: [{ model: AudioEvidence, as: 'audio', attributes: [], where: { owner_id: ownerId }, required: true }],
        raw: true,
      })
      cond.push({
        [Op.or]: [
          { status: ['na_fila', 'transcrevendo'] },
          { id: [...new Set(comAnaliseGerando.map((a: any) => a.audio_id as string))] },
        ],
      })
    } else if (f.status) {
      cond.push({ status: f.status })
    }
    const q = f.q?.trim().toLowerCase()
    if (q) {
      cond.push(sqlWhere(fn('lower', col('AudioEvidence.original_name')), { [Op.like]: `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` }))
    }
    return AudioEvidence.findAndCountAll({
      where: { [Op.and]: cond },
      include: [{ model: Conversation, as: 'conversation', attributes: ['title'], required: false }],
      order: [['created_at', 'DESC'], ['id', 'DESC']],
      limit: f.perPage,
      offset: (f.page - 1) * f.perPage,
    })
  }

  /** Áudios de uma conversa do dono (chips do chat). */
  static listByConversation(conversationId: string, ownerId: string) {
    return AudioEvidence.findAll({ where: { conversation_id: conversationId, owner_id: ownerId }, order: [['created_at', 'ASC']] })
  }

  /** Todos os áudios de uma conversa (exclusão da conversa — dono já validado por quem chama). */
  static listAllByConversation(conversationId: string) {
    return AudioEvidence.findAll({ where: { conversation_id: conversationId } })
  }

  /** Quantas análises em andamento por áudio (lista). */
  static async pendingAnalysesCount(audioIds: string[]): Promise<Map<string, number>> {
    const mapa = new Map<string, number>()
    if (!audioIds.length) return mapa
    const linhas = (await AudioAnalysis.findAll({
      attributes: ['audio_id', [fn('count', col('id')), 'total']],
      where: { audio_id: audioIds, status: 'gerando' },
      group: ['audio_id'],
      raw: true,
    })) as unknown as Array<{ audio_id: string; total: number | string }>
    for (const l of linhas) mapa.set(l.audio_id, Number(l.total))
    return mapa
  }

  /**
   * Remove o áudio e tudo o que deriva dele numa transação, sem depender do ON DELETE CASCADE
   * (os testes usam SQLite sem FKs). Degravações exportadas ficam (audio_evidence_id = null).
   */
  static async destroyWithChildren(audioId: string, transaction: Transaction): Promise<void> {
    const transcricoes = await AudioTranscript.findAll({ where: { audio_id: audioId }, attributes: ['id'], transaction })
    const ids = transcricoes.map((t) => t.id)
    if (ids.length) await AudioSegment.destroy({ where: { transcript_id: ids }, transaction })
    await AudioTranscript.destroy({ where: { audio_id: audioId }, transaction })
    await AudioSpeaker.destroy({ where: { audio_id: audioId }, transaction })
    await AudioJob.destroy({ where: { audio_id: audioId }, transaction })
    await AudioAnalysis.destroy({ where: { audio_id: audioId }, transaction })
    const docs = await Documents.findAll({ where: { audio_evidence_id: audioId } as any, attributes: ['id'], transaction })
    const docIds = docs.map((d) => d.getDataValue('id'))
    if (docIds.length) {
      await ConversationDocuments.destroy({ where: { document_id: docIds }, transaction })
      await Documents.destroy({ where: { id: docIds }, transaction })
    }
    const { default: GeneratedDocument } = await import('../models/GeneratedDocument.js')
    await GeneratedDocument.update({ audio_evidence_id: null }, { where: { audio_evidence_id: audioId }, transaction })
    await AudioEvidence.destroy({ where: { id: audioId }, transaction })
  }
}
