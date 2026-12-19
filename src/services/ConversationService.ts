import { AudioEvidenceService } from './audio/AudioEvidenceService.js'
import { ConversationRepository } from '../repositories/ConversationRepository.js'
import { MinioService } from './Minioservice.js'
import { GeneratedDocumentService } from './GeneratedDocumentService.js'
import { RagOperationRepository } from '../repositories/RagOperationRepository.js'
import Conversation from '../models/conversation.js'
import Messages from '../models/messages.js'
import { DocumentNotFoundError, InternalServerError } from '../errors/errors.js'
import { Logger } from '../utils/logger.js'

const log = new Logger()

/** confidence / validation_status / risk_level gravados no metadata da resposta (null se ausentes). */
function validacaoDaMensagem(metadata: Record<string, unknown> | null | undefined) {
    const meta = metadata ?? {}
    const numero = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
    const texto = (v: unknown) => (typeof v === 'string' && v ? v : null)
    return {
        confidence: numero(meta['confidence']),
        validation_status: texto(meta['validation_status']),
        risk_level: texto(meta['risk_level']),
    }
}

export class ConversationService {

    // ─────────────────────────────────────────────
    // CRUD base
    // ─────────────────────────────────────────────
    static async create(payload: any) {
        const created = await ConversationRepository.create(payload)
        return created.toJSON()
    }

    static async findById(id: string) {
        const item = await ConversationRepository.findById(id)
        if (!item) throw new DocumentNotFoundError()
        return item.toJSON()
    }

    static async findAll() {
        const items = await ConversationRepository.findAll()
        return items.map((i: any) => i.toJSON())
    }

    static async update(id: string, payload: any) {
        const updatedRows = await ConversationRepository.update(id, payload)
        if (updatedRows === 0) throw new DocumentNotFoundError()
        const updated = await ConversationRepository.findById(id)
        return updated?.toJSON()
    }

    /**
     * Exclui a conversa com as mensagens e os documentos gerados (registros + arquivos no MinIO).
     * Caminho único usado por DELETE /api/conversations/:id e DELETE /api/chat/conversation/:id.
     * O chamador já validou o dono.
     */
    static async delete(id: string) {
        const conversa = await Conversation.findByPk(id)
        if (!conversa) throw new DocumentNotFoundError()
        await GeneratedDocumentService.removeAllForConversation(id)
        // Spec 007 (R12): áudios da conversa — RAG, MinIO, versões, análises e jobs (fica o evento de auditoria)
        await AudioEvidenceService.removeAllForConversation(id, conversa.get('user_id') as string)
        // As FKs têm CASCADE no Postgres; aqui garante também onde não há (SQLite dos testes)
        await Messages.destroy({ where: { conversations_id: id } })
        await conversa.destroy()
        return true
    }

    // ─────────────────────────────────────────────
    // Listar conversas do usuário autenticado
    // ─────────────────────────────────────────────
    static async listMyConversations(
        userId: string,
        page: number = 1,
        limit: number = 20,
        filtros: { q?: string; favoritas?: boolean } = {}
    ) {
        try {
            return await ConversationRepository.findAllByUser(userId, page, limit, filtros)
        } catch (error: any) {
            log.error('[ConversationService] Erro ao listar conversas', error as Error, { userId })
            throw new InternalServerError('Não foi possível listar as conversas.')
        }
    }

    // ─────────────────────────────────────────────
    // Buscar mensagens de uma conversa
    // Valida que a conversa pertence ao usuário
    // ─────────────────────────────────────────────
    static async getMessages(conversationId: string, userId: string, page: number = 1, limit: number = 50) {
        try {
            const result = await ConversationRepository.findMessagesByConversation(
                conversationId,
                userId,
                page,
                limit
            )

            if (!result) throw new DocumentNotFoundError()

            // Documentos Word gerados a partir de cada resposta (spec 001)
            const documentos = await GeneratedDocumentService.listByMessage(conversationId, userId)

            // Estado da operação de cada pergunta (spec 003, A.5): a tela restaura "precisa de verificação"
            const operacoes = await RagOperationRepository.operationsByUserMessage(conversationId, userId)

            // URLs de PDF expiram: gera uma nova a partir do objeto salvo na mensagem
            const messages = await Promise.all(
                result.messages.map(async (m: any) => {
                    const operacao = operacoes.get(m.id)
                    const comDocs = {
                        ...m,
                        documents: documentos.get(m.id) ?? [],
                        ...(operacao ? { operation: operacao } : {}),
                        // Resposta da IA: validação e risco como vieram do RAG (spec 003, A.5); antigas → null
                        ...(m.role === 'assistant' ? validacaoDaMensagem(m.metadata) : {}),
                    }
                    const pdfObject = m.metadata?.pdf_object
                    if (!pdfObject) return comDocs
                    try {
                        return { ...comDocs, pdf_url: await MinioService.gerarUrlTemporaria(pdfObject, 3600) }
                    } catch {
                        return comDocs
                    }
                })
            )

            // Spec 007: chips dos áudios enviados nesta conversa
            const audio_evidences = await AudioEvidenceService.listForConversation(conversationId, userId)

            return { ...result, messages, audio_evidences }
        } catch (error: any) {
            if (error instanceof DocumentNotFoundError) throw error
            log.error('[ConversationService] Erro ao buscar mensagens', error as Error, { userId })
            throw new InternalServerError('Não foi possível buscar as mensagens.')
        }
    }
}