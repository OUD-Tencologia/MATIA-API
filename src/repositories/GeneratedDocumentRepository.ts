import { Op, col, fn, where as sqlWhere, type WhereOptions } from 'sequelize'
import Conversation from '../models/conversation.js'
import GeneratedDocument, { type GeneratedDocumentCreationAttributes } from '../models/GeneratedDocument.js'

/** Acesso a `generated_documents`. Toda consulta filtra pelo dono (constituição, Princípio III). */
export interface ListFilters {
  q?: string
  legalDocType?: string
  from?: Date
  /** exclusivo */
  to?: Date
  page: number
  limit: number
}

export class GeneratedDocumentRepository {
  /** "Meus Documentos": do dono, mais recentes primeiro, com o título da conversa de origem. */
  static list(ownerId: string, f: ListFilters) {
    const cond: WhereOptions[] = [{ owner_id: ownerId }]
    const q = f.q?.trim().toLowerCase()
    if (q) cond.push(sqlWhere(fn('lower', col('GeneratedDocument.title')), { [Op.like]: `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` }))
    if (f.legalDocType) cond.push({ legal_doc_type: f.legalDocType })
    if (f.from) cond.push({ created_at: { [Op.gte]: f.from } })
    if (f.to) cond.push({ created_at: { [Op.lt]: f.to } })
    return GeneratedDocument.findAndCountAll({
      where: { [Op.and]: cond },
      include: [{ model: Conversation, as: 'conversation', attributes: ['title'], required: false }],
      order: [['created_at', 'DESC'], ['id', 'DESC']],
      limit: f.limit,
      offset: (f.page - 1) * f.limit,
    })
  }

  static create(data: GeneratedDocumentCreationAttributes) {
    return GeneratedDocument.create(data)
  }

  static findByIdForOwner(id: string, ownerId: string) {
    return GeneratedDocument.findOne({ where: { id, owner_id: ownerId } })
  }

  /** Documentos de uma conversa do dono (para os cards ao reabrir a conversa). */
  static listByConversation(conversationId: string, ownerId: string) {
    return GeneratedDocument.findAll({
      where: { conversation_id: conversationId, owner_id: ownerId },
      order: [['created_at', 'ASC']],
    })
  }

  /** Todos os documentos da conversa, de qualquer dono (exclusão da conversa — dono já validado). */
  static listAllByConversation(conversationId: string) {
    return GeneratedDocument.findAll({ where: { conversation_id: conversationId } })
  }

  static destroyByIds(ids: string[]) {
    if (!ids.length) return Promise.resolve(0)
    return GeneratedDocument.destroy({ where: { id: { [Op.in]: ids } } })
  }
}
