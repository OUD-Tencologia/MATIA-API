import { Op } from 'sequelize'
import Messages from '../models/messages.js'
import Conversation from '../models/conversation.js'

/**
 * Mensagens sempre pelo dono da conversa (auditoria de segurança 2026-12-03):
 * nenhum método lista, lê, altera ou apaga mensagem de conversa de outro usuário.
 */
export class MessageRepository {

    static async conversaPertence(conversationId: string, userId: string): Promise<boolean> {
        const n = await Conversation.count({ where: { id: conversationId, user_id: userId } })
        return n > 0
    }

    private static async idsDasConversas(userId: string): Promise<string[]> {
        const conversas = await Conversation.findAll({ where: { user_id: userId }, attributes: ['id'] })
        return conversas.map((c) => c.get('id') as string)
    }

    static async create(payload: any) {
        return await Messages.create(payload)
    }

    static async findByIdForUser(id: string, userId: string) {
        const msg = await Messages.findByPk(id)
        if (!msg) return null
        return (await this.conversaPertence(msg.get('conversations_id') as string, userId)) ? msg : null
    }

    static async findAllForUser(userId: string) {
        const ids = await this.idsDasConversas(userId)
        if (!ids.length) return []
        return await Messages.findAll({ where: { conversations_id: { [Op.in]: ids } }, order: [['created_at', 'ASC']] })
    }

    static async updateForUser(id: string, userId: string, payload: any) {
        if (!(await this.findByIdForUser(id, userId))) return 0
        const [updatedRows] = await Messages.update(payload, { where: { id } })
        return updatedRows
    }

    static async deleteForUser(id: string, userId: string) {
        if (!(await this.findByIdForUser(id, userId))) return 0
        return await Messages.destroy({ where: { id } })
    }
}
