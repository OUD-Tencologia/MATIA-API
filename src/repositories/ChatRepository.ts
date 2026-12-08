import type { Transaction } from "sequelize";
import Messages from "../models/messages.js";
import Conversation from "../models/conversation.js";

/** Metadados extras da resposta da IA guardados em `messages.metadata` (para reabrir a conversa completa). */
export interface AssistantMessageExtra {
    sources?: unknown[];
    pdf_object?: string | null;
    interaction_id?: string | null;
    /** Spec 001: tipo de peça da resposta (contestacao, peticao_inicial...) */
    legal_doc_type?: string | null;
    /** Spec 001: 'docx_offer' = resposta curta a um pedido só de Word */
    kind?: 'docx_offer';
    /** Spec 003: operação que gerou a resposta e dados de validação do RAG */
    operation_id?: string;
    confidence?: number | null;
    validation_status?: string | null;
    risk_level?: string | null;
}

export class ChatRepository {

    /**
     * Salva a pergunta do usuário (criando a conversa se preciso).
     * Com `transaction`, participa da transação de quem chamou (spec 003: pergunta + operação juntas).
     */
    static async salvarMensagemTexto(
        userId: string,
        companyId: string | null,
        content: string,
        conversationId?: string | null,
        opcoes: { transaction?: Transaction; operationId?: string; request?: Record<string, unknown> } = {}
    ): Promise<{ conversationId: string; messageId: string }> {
        const executar = async (transacao: Transaction) => {
            let activeConversationId = conversationId ?? null;

            if (!activeConversationId) {
                const novaConversa = await Conversation.create({
                    user_id: userId,
                    company_id: companyId,
                    title: content.substring(0, 40) + '...', // O título da conversa é o começo da pergunta
                    is_favorite: false,
                    last_message_at: new Date()
                }, { transaction: transacao, returning: true });

                activeConversationId = (novaConversa.getDataValue('id') || novaConversa.id) as string;
                if (!activeConversationId) {
                    throw new Error("O Sequelize criou a conversa, mas não conseguiu capturar o ID gerado pelo banco.");
                }
            } else {
                await Conversation.update(
                    { last_message_at: new Date() },
                    { where: { id: activeConversationId }, transaction: transacao }
                );
            }

            const mensagem = await Messages.create({
                conversations_id: activeConversationId,
                role: 'user',
                content: content,
                metadata: {
                    origin: 'text',
                    ...(opcoes.operationId ? { operation_id: opcoes.operationId } : {}),
                    // pedido original (sem a pergunta), para "verificar novamente" reenviar igual (spec 003)
                    ...(opcoes.request ? { request: opcoes.request } : {}),
                }
            }, { transaction: transacao });

            return { conversationId: activeConversationId, messageId: mensagem.get('id') as string };
        };

        if (opcoes.transaction) return executar(opcoes.transaction);
        return Messages.sequelize!.transaction(executar);
    }

    /** Salva a resposta da IA: qual IA gerou, as fontes e o PDF (para reabrir a conversa completa). */
    static async salvarMensagemIA(
        conversationId: string,
        content: string,
        iaModel: string,
        extra: AssistantMessageExtra = {},
        opcoes: { transaction?: Transaction } = {}
    ) {
        return await Messages.create({
            conversations_id: conversationId,
            role: 'assistant',
            content: content,
            metadata: { model: iaModel, ...extra }
        }, { transaction: opcoes.transaction });
    }
}
