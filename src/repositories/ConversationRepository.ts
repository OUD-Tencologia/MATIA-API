import { Op } from 'sequelize'
import Conversation from '../models/conversation.js'
import Messages from '../models/messages.js'

export class ConversationRepository {

    // ─────────────────────────────────────────────
    // CRUD base
    // ─────────────────────────────────────────────
    static async create(payload: any) {
        return await Conversation.create(payload)
    }

    static async findById(id: string) {
        return await Conversation.findByPk(id)
    }

    static async findAll() {
        return await Conversation.findAll()
    }

    static async update(id: string, payload: any) {
        const [updatedRows] = await Conversation.update(payload, { where: { id } })
        return updatedRows
    }

    static async delete(id: string) {
        return await Conversation.destroy({ where: { id } })
    }

    // ─────────────────────────────────────────────
    // NOVO: Listar conversas do usuário autenticado
    // com paginação, ordenadas pela mais recente
    // ─────────────────────────────────────────────
    static async findAllByUser(
        userId: string,
        page: number = 1,
        limit: number = 20,
        filtros: { q?: string; favoritas?: boolean } = {}
    ) {
        const offset = (page - 1) * limit
        const where: any = { user_id: userId }
        if (filtros.q?.trim()) {
            // iLike só existe no Postgres; no SQLite (testes) o LIKE já ignora maiúsculas
            const like = Conversation.sequelize!.getDialect() === 'postgres' ? Op.iLike : Op.like
            where.title = { [like]: `%${filtros.q.trim()}%` }
        }
        if (filtros.favoritas) where.is_favorite = true

        const { count, rows } = await Conversation.findAndCountAll({
            where,
            order: [['last_message_at', 'DESC']],
            limit,
            offset,
        })

        return {
            data: rows.map(r => r.toJSON()),
            total: count,
            page,
            limit,
            totalPages: Math.ceil(count / limit),
        }
    }

    // ─────────────────────────────────────────────
    // Mensagens de uma conversa, paginadas a partir das MAIS RECENTES:
    // page 1 = últimas `limit` mensagens, page 2 = as anteriores, etc.
    // Cada página volta em ordem cronológica.
    // ─────────────────────────────────────────────
    static async findMessagesByConversation(
        conversationId: string,
        userId: string,
        page: number = 1,
        limit: number = 50
    ) {
        // Verifica se a conversa pertence ao usuário
        const conversa = await Conversation.findOne({
            where: { id: conversationId, user_id: userId },
        })

        if (!conversa) return null // controller trata como 404

        const offset = (page - 1) * limit

        const { count, rows } = await Messages.findAndCountAll({
            where: { conversations_id: conversationId },
            order: [['created_at', 'DESC']],
            limit,
            offset,
        })

        return {
            conversation: conversa.toJSON(),
            messages: rows.map(r => r.toJSON()).reverse(),
            total: count,
            page,
            limit,
            totalPages: Math.ceil(count / limit),
        }
    }

    // Últimas mensagens da conversa (contexto para a IA), em ordem cronológica
    static async findRecentMessages(conversationId: string, limit: number) {
        const rows = await Messages.findAll({
            where: { conversations_id: conversationId, role: { [Op.in]: ['user', 'assistant'] } },
            order: [['created_at', 'DESC']],
            limit,
        })
        return rows.map(r => r.toJSON()).reverse()
    }

    // ─────────────────────────────────────────────
    // Spec 001: escolha da resposta que vira documento
    // ─────────────────────────────────────────────

    /** Conversa do usuário, ou null (não revela se existe para outro dono). */
    static async findOwned(conversationId: string, userId: string) {
        return await Conversation.findOne({ where: { id: conversationId, user_id: userId } })
    }

    /** Respostas da IA com conteúdo, mais recentes primeiro (ignora as mensagens curtas de oferta de Word). */
    static async findAssistantMessages(conversationId: string, limit: number) {
        const rows = await Messages.findAll({
            where: { conversations_id: conversationId, role: 'assistant' },
            order: [['created_at', 'DESC']],
            limit: limit * 3,
        })
        return rows
            .map(r => r.toJSON() as any)
            .filter(m => String(m.content ?? '').trim() && m.metadata?.kind !== 'docx_offer')
            .slice(0, limit)
    }

    static async findMessageInConversation(messageId: string, conversationId: string) {
        const row = await Messages.findOne({ where: { id: messageId, conversations_id: conversationId } })
        return row ? (row.toJSON() as any) : null
    }

    /** Pergunta do usuário imediatamente anterior a uma resposta (para sugerir o título). */
    static async findQuestionBefore(conversationId: string, before: Date) {
        const row = await Messages.findOne({
            where: { conversations_id: conversationId, role: 'user', created_at: { [Op.lte]: before } },
            order: [['created_at', 'DESC']],
        })
        return row ? String(row.get('content') ?? '') : null
    }
}
