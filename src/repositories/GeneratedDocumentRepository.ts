import { Op } from 'sequelize'
import GeneratedDocument, { type GeneratedDocumentCreationAttributes } from '../models/GeneratedDocument.js'

/** Acesso a `generated_documents`. Toda consulta filtra pelo dono (constituição, Princípio III). */
export class GeneratedDocumentRepository {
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
