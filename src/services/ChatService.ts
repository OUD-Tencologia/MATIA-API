import { UserRepository } from '../repositories/UserRepository.js';
import { ChatRepository } from '../repositories/ChatRepository.js';
import { ConversationRepository } from '../repositories/ConversationRepository.js';
import { MinioService } from '../services/Minioservice.js';
import { PdfService } from '../services/PdfService.js';
import { NotFoundError } from '../errors/errors.js';
import { CompanyAccessGuard } from './CompanyAccessGuard.js';
import type { AskQuestionDTO, ChatResponseDTO, DocumentOfferDTO } from "../dtos/ChatDTO.js";
import { GeneratedDocumentService } from './GeneratedDocumentService.js';
import { DocxIntentDetector } from './docx/DocxIntentDetector.js';
import { LegalDocTypeDetector } from './docx/LegalDocTypeDetector.js';
import { Logger } from '../utils/logger.js';
import Messages from '../models/messages.js';
import type RagOperation from '../models/RagOperation.js';
import { RagOperationRepository } from '../repositories/RagOperationRepository.js';
import { RagClient } from './rag/RagClient.js';
import { runAskFlow, failAfterCall } from './rag/askFlow.js';
import { billingDaOperacao, extractBilling, publicCost, validationOf } from './rag/ragMetadata.js';
import { requestFingerprint } from '../utils/idempotencyKey.js';

/** Quantas mensagens anteriores vão como contexto para a IA (CHAT_HISTORY_MESSAGES no .env). */
const HISTORICO_MENSAGENS = Number(process.env['CHAT_HISTORY_MESSAGES'] || 10);
/** Limite de caracteres por mensagem do histórico (evita estourar o contexto com respostas longas). */
const HISTORICO_MAX_CHARS = 2000;
/** Identificação da operação (cabeçalho Idempotency-Key) e da requisição (logs/RAG). */
export interface AskOptions {
    idempotencyKey: string;
    requestId?: string;
}

const log = new Logger();

export class ChatService {

    /**
     * Últimas mensagens da conversa no formato [{ role, content }], em ordem cronológica.
     * Busca ANTES de salvar a pergunta atual, para ela não aparecer duplicada.
     */
    static async montarHistorico(conversationId: string | null | undefined, userId: string) {
        if (!conversationId || HISTORICO_MENSAGENS <= 0) return [];
        // Só usa o histórico se a conversa for do próprio usuário
        const conversa = await ConversationRepository.findById(conversationId);
        if (!conversa || conversa.get('user_id') !== userId) return [];
        const mensagens = await ConversationRepository.findRecentMessages(conversationId, HISTORICO_MENSAGENS);
        // O RAG rejeita a pergunta inteira (422) se alguma mensagem do histórico vier vazia
        return mensagens
            .map((m: any) => ({
                role: m.role as 'user' | 'assistant',
                content: String(m.content ?? '').trim().slice(0, HISTORICO_MAX_CHARS),
            }))
            .filter((m) => m.content.length > 0);
    }

    /**
     * Pergunta jurídica ao RAG como operação idempotente (spec 003, US1).
     * Ordem: empresa ativa → posse da conversa → operação (replay/reenvio/nova) → RAG.
     */
    static async askMatia(dto: AskQuestionDTO, userId: string, opts: AskOptions): Promise<ChatResponseDTO> {
        const { companyId } = await CompanyAccessGuard.assertActive(userId);

        // Conversa informada precisa ser do usuário (senão a pergunta iria para a conversa de outro)
        const conversaInformada = dto.conversation_id || null;
        if (conversaInformada && !(await ConversationRepository.findOwned(conversaInformada, userId))) {
            throw new NotFoundError('Conversa', conversaInformada);
        }

        // Spec 001: intenção de Word, precedência Word > PDF, tipo de peça pedido
        const pedeWord = DocxIntentDetector.isDocxRequest(dto.question);
        const soWord = DocxIntentDetector.isOnlyDocxRequest(dto.question);
        const isPdf = DocxIntentDetector.shouldGeneratePdf(dto.question);
        // Tipo de peça pedido: a dica do atalho (se válida) ou o detectado na pergunta (R12)
        const tipoPedido = LegalDocTypeDetector.isValid(dto.document_type)
            ? dto.document_type
            : LegalDocTypeDetector.detectFromQuestion(dto.question);

        // Pedido só do arquivo: não chama o RAG — oferece o Word da última peça da conversa
        if (soWord) return await this.responderPedidoDeWord(dto, userId, companyId, conversaInformada);

        const pedido = {
            conversation_id: conversaInformada,
            response_style: dto.response_style ?? null,
            document_type: dto.document_type ?? null,
        };
        const fingerprint = requestFingerprint('ask', { question: dto.question, ...pedido });

        const resultado = await runAskFlow({
            kind: 'ask',
            userId,
            companyId,
            idempotencyKey: opts.idempotencyKey,
            requestId: opts.requestId,
            question: dto.question,
            conversationId: conversaInformada,
            fingerprint,
            clientRequest: pedido,
            // Histórico montado ANTES de salvar a pergunta, para ela não aparecer duplicada
            buildBody: async (config) => {
                const corpo: Record<string, unknown> = {
                    question: dto.question,
                    ia: config.ia,
                    ia_model: config.ia_model,
                    chat_history: await this.montarHistorico(conversaInformada, userId),
                    include_sources: true,
                    response_style: dto.response_style || 'equilibrada',
                    jurisdicao: 'federal',
                };
                // Tipo de peça para o RAG (R12): só com a flag ligada, até o RAG aceitar o campo
                if (process.env['MATIA_RAG_SEND_DOCUMENT_TYPE'] === 'true') corpo['document_type'] = tipoPedido;
                return corpo;
            },
            call: (corpo, ctx, chave) => RagClient.ask(corpo, ctx, chave),
        });

        if (resultado.mode === 'replay') return this.montarReplay(resultado.op, pedeWord);

        const { op, data, body } = resultado;
        try {
            const resposta = String(data['answer'] ?? '');

            // Gerar PDF se solicitado (falha no PDF não derruba a resposta)
            let pdfUrl: string | null = null;
            let pdfObject: string | null = null;
            if (isPdf) {
                try {
                    const titulo = PdfService.getTitleFromQuestion(dto.question);
                    const pdfBuffer = await PdfService.generateFromText(resposta, { title: titulo });
                    const fileName = `${titulo.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}.pdf`;
                    const pdf = await MinioService.uploadPdfBuffer(pdfBuffer, fileName, userId, companyId);
                    pdfUrl = pdf.url;
                    pdfObject = pdf.objectName;
                } catch (pdfError) {
                    log.error('[ChatService] Erro ao gerar PDF', pdfError as Error, { userId });
                }
            }

            // Tipo de peça: o da resposta; se não der para saber, o pedido (quando a resposta é longa)
            const tipoResposta =
                LegalDocTypeDetector.detectFromAnswer(resposta) ??
                (tipoPedido && resposta.length > 800 ? tipoPedido : null);
            const billing = extractBilling(data);
            const validacao = validationOf(data);

            // Resposta + consumo + contadores numa transação, uma única vez por operação
            const messageId = await RagOperationRepository.completeAsk(op.id, userId, {
                conversationId: op.conversation_id as string,
                content: resposta,
                iaModel: String(body['ia_model'] ?? ''),
                extra: {
                    sources: (data['sources'] as unknown[]) || [],
                    pdf_object: pdfObject,
                    interaction_id: billing.interactionId,
                    legal_doc_type: tipoResposta,
                    ...validacao,
                },
            }, billing);

            // Outra requisição concluiu antes: devolve o resultado dela
            if (!messageId) return this.montarReplay((await RagOperationRepository.findById(op.id))!, pedeWord);

            // Pediu a peça já em Word ("gere uma contestação em word"): oferece o documento desta resposta
            const documentOffer = pedeWord
                ? await this.montarOferta(userId, op.conversation_id as string, messageId)
                : null;

            return {
                answer: resposta,
                sources: (data['sources'] as ChatResponseDTO['sources']) || [],
                interaction_id: billing.interactionId,
                conversation_id: op.conversation_id as string,
                pdf_url: pdfUrl,
                message_id: messageId,
                legal_doc_type: tipoResposta,
                document_offer: documentOffer,
                operation: { id: op.id, status: 'completed', replayed: false },
                usage: billing.usage,
                cost: publicCost(billing),
                ...validacao,
            };
        } catch (err) {
            return failAfterCall(op, err);
        }
    }

    /**
     * Resultado de uma operação já concluída, a partir do que foi gravado (sem chamar o RAG e sem
     * contar consumo de novo). A oferta de Word não gera arquivo no replay.
     */
    private static async montarReplay(op: RagOperation, pedeWord: boolean): Promise<ChatResponseDTO> {
        const mensagem = op.assistant_message_id ? await Messages.findByPk(op.assistant_message_id) : null;
        const meta = (mensagem?.get('metadata') ?? {}) as Record<string, any>;
        let pdfUrl: string | null = null;
        if (meta['pdf_object']) {
            pdfUrl = await MinioService.gerarUrlTemporaria(meta['pdf_object'], 3600).catch(() => null);
        }
        const messageId = (mensagem?.get('id') as string | undefined) ?? undefined;
        return {
            answer: String(mensagem?.get('content') ?? ''),
            sources: meta['sources'] ?? [],
            interaction_id: op.rag_interaction_id,
            conversation_id: op.conversation_id ?? undefined,
            pdf_url: pdfUrl,
            message_id: messageId,
            legal_doc_type: meta['legal_doc_type'] ?? null,
            document_offer: pedeWord ? { requested: true, source_message_id: messageId ?? null } : null,
            operation: { id: op.id, status: 'completed', replayed: true },
            usage: op.usage,
            cost: publicCost(billingDaOperacao(op)),
            confidence: meta['confidence'] ?? null,
            validation_status: meta['validation_status'] ?? null,
            risk_level: meta['risk_level'] ?? null,
        };
    }

    /**
     * Oferta de Word para uma resposta. Com "não perguntar novamente", já gera o documento
     * (pelo caminho único do GeneratedDocumentService); se a geração falhar, devolve só a oferta.
     */
    private static async montarOferta(userId: string, conversationId: string, sourceMessageId: string | null): Promise<DocumentOfferDTO> {
        const oferta: DocumentOfferDTO = { requested: true, source_message_id: sourceMessageId };
        if (!sourceMessageId || !(await UserRepository.getDocxSkipConfirmation(userId))) return oferta;
        try {
            const gerado = await GeneratedDocumentService.generate(userId, {
                conversation_id: conversationId,
                message_id: sourceMessageId,
            });
            return { ...oferta, document: gerado.document, download_url: gerado.download_url };
        } catch (err) {
            log.error('[ChatService] Falha ao gerar o Word direto (preferência sem confirmação)', err as Error, { userId });
            return oferta;
        }
    }

    /** Pedido só de Word: salva a pergunta e uma resposta curta, sem chamar o RAG (research.md R6). */
    private static async responderPedidoDeWord(
        dto: AskQuestionDTO,
        userId: string,
        companyId: string | null,
        conversaInformada: string | null
    ): Promise<ChatResponseDTO> {
        const origem = await GeneratedDocumentService.findSourceMessageForOffer(conversaInformada, userId);
        const { conversationId } = await ChatRepository.salvarMensagemTexto(userId, companyId, dto.question, conversaInformada);
        const resposta = origem
            ? 'Preparei o documento da sua última peça em Word. Confira o título e o modelo antes de gerar.'
            : 'Ainda não há uma peça nesta conversa para gerar o Word. Peça primeiro a peça (por exemplo: "gere uma contestação para o processo...") e depois clique em "Gerar Word" na resposta.';
        const mensagem = await ChatRepository.salvarMensagemIA(conversationId, resposta, 'matia', {
            kind: 'docx_offer',
            legal_doc_type: null,
        });
        return {
            answer: resposta,
            sources: [],
            interaction_id: null,
            kind: 'docx_offer',
            conversation_id: conversationId,
            pdf_url: null,
            message_id: mensagem.get('id') as string,
            legal_doc_type: null,
            document_offer: await this.montarOferta(userId, conversationId, origem),
        };
    }
}