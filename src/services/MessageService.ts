import { MessageRepository } from '../repositories/MessageRepository.js'
import { DocumentNotFoundError, InternalServerError } from '../errors/errors.js'

export class MessageService {

    static async create(userId: string, payload: {
        conversations_id: string
        content: string
        role: 'user' | 'assistant' | 'system'
        metadata?: object | null
    }) {
        // Só grava em conversa do próprio usuário
        if (!(await MessageRepository.conversaPertence(payload.conversations_id, userId))) {
            throw new DocumentNotFoundError()
        }
        try {
            const created = await MessageRepository.create(payload)
            return created.toJSON()
        } catch (error: any) {
            console.error('[MessageService] Erro ao criar mensagem:', error.message)
            throw new InternalServerError('Não foi possível criar a mensagem.')
        }
    }

    static async findById(id: string, userId: string) {
        try {
            const item = await MessageRepository.findByIdForUser(id, userId)
            if (!item) throw new DocumentNotFoundError()
            return item.toJSON()
        } catch (error: any) {
            if (error instanceof DocumentNotFoundError) throw error
            console.error('[MessageService] Erro ao buscar mensagem:', error.message)
            throw new InternalServerError('Não foi possível buscar a mensagem.')
        }
    }

    static async findAll(userId: string) {
        try {
            const items = await MessageRepository.findAllForUser(userId)
            return items.map(i => i.toJSON())
        } catch (error: any) {
            console.error('[MessageService] Erro ao listar mensagens:', error.message)
            throw new InternalServerError('Não foi possível listar as mensagens.')
        }
    }

    static async update(id: string, userId: string, payload: {
        content?: string
        role?: 'user' | 'assistant' | 'system'
        metadata?: object | null
    }) {
        try {
            if (payload.role && !['user', 'assistant', 'system'].includes(payload.role)) {
                throw new Error('Role inválido.')
            }

            const updatedRows = await MessageRepository.updateForUser(id, userId, payload)
            if (updatedRows === 0) throw new DocumentNotFoundError()

            const updated = await MessageRepository.findByIdForUser(id, userId)
            return updated?.toJSON()
        } catch (error: any) {
            if (error instanceof DocumentNotFoundError) throw error
            console.error('[MessageService] Erro ao atualizar mensagem:', error.message)
            throw new InternalServerError('Não foi possível atualizar a mensagem.')
        }
    }

    static async delete(id: string, userId: string) {
        try {
            const deleted = await MessageRepository.deleteForUser(id, userId)
            if (deleted === 0) throw new DocumentNotFoundError()
            return true
        } catch (error: any) {
            if (error instanceof DocumentNotFoundError) throw error
            console.error('[MessageService] Erro ao deletar mensagem:', error.message)
            throw new InternalServerError('Não foi possível deletar a mensagem.')
        }
    }
}