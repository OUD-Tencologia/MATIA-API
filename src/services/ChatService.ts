import axios from 'axios';
import { UserRepository } from '../repositories/UserRepository.js';
import { LlmConfigRepository } from '../repositories/LlmConfigRepository.js';
import { ChatRepository } from '../repositories/ChatRepository.js';
import { ConversationRepository } from '../repositories/ConversationRepository.js';
import { MinioService } from '../services/Minioservice.js';
import { PdfService } from '../services/PdfService.js';
import { InternalServerError, NotFoundError, RagRequestRejectedError } from '../errors/errors.js';
import { AppError } from '../errors/appError.js';
import { CompanyAccessGuard } from './CompanyAccessGuard.js';
import type { AskQuestionDTO, ChatResponseDTO, DocumentOfferDTO } from "../dtos/ChatDTO.js";
import { GeneratedDocumentService } from './GeneratedDocumentService.js';
import { DocxIntentDetector } from './docx/DocxIntentDetector.js';
import { LegalDocTypeDetector } from './docx/LegalDocTypeDetector.js';
import { Logger } from '../utils/logger.js';
import * as http from "node:http";
import { ragBaseUrl } from '../config/rag.js';
import * as https from "node:https";

/** Quantas mensagens anteriores vão como contexto para a IA (CHAT_HISTORY_MESSAGES no .env). */
const HISTORICO_MENSAGENS = Number(process.env['CHAT_HISTORY_MESSAGES'] || 10);
/** Limite de caracteres por mensagem do histórico (evita estourar o contexto com respostas longas). */
const HISTORICO_MAX_CHARS = 2000;
/** Tempo máximo esperando o RAG (peças longas podem levar mais de um minuto). */
const RAG_TIMEOUT_MS = Number(process.env['MATIA_RAG_TIMEOUT_MS'] || 180_000);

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

    static async askMatia(dto: AskQuestionDTO, userId: string): Promise<ChatResponseDTO> {
        try {
            // 1–2. Usuário existe e a empresa está ativa (SUPER-ADMIN não tem empresa)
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

            // 3. Buscar a IA Padrão
            const config = await LlmConfigRepository.findPadrao();
            if (!config) throw new Error('Nenhuma configuração de Inteligência Artificial ativa foi encontrada no sistema.');

            // 5. Histórico da conversa (contexto) e depois salvar a pergunta no banco
            const chatHistory = await this.montarHistorico(conversaInformada, userId);
            const { conversationId } = await ChatRepository.salvarMensagemTexto(
                userId,
                companyId,
                dto.question,
                conversaInformada
            );

            // 6. Chamar o RAG
            const payload: Record<string, unknown> = {
                question: dto.question,
                user_id: userId,
                company_id: companyId || "matia-super-admin",
                ia: config.ia,
                ia_model: config.ia_model,
                client_api_key: config.api_key,
                temperature: config.temperatura,
                max_tokens: config.max_tokens,
                chat_history: chatHistory,
                include_sources: true,
                response_style: dto.response_style || "equilibrada",
                jurisdicao: "federal"
            };
            // Tipo de peça para o RAG (R12): só com a flag ligada, até o RAG aceitar o campo
            if (process.env['MATIA_RAG_SEND_DOCUMENT_TYPE'] === 'true') payload['document_type'] = tipoPedido;

            const pythonResponse = await axios.post(`${ragBaseUrl()}/ask`, payload, {
                headers: {
                    'X-API-Key': process.env['MATIA_RAG_API_KEY'],
                    'Content-Type': 'application/json'
                },
                proxy: false,
                timeout: RAG_TIMEOUT_MS,
                httpAgent: new http.Agent({ keepAlive: true }),
                httpsAgent: new https.Agent({ keepAlive: true })
            });

            const data = pythonResponse.data;

            // 7. Gerar PDF se solicitado
            let pdfUrl: string | null = null;
            let pdfObject: string | null = null;

            if (isPdf) {
                try {
                    const titulo = PdfService.getTitleFromQuestion(dto.question);
                    const pdfBuffer = await PdfService.generateFromText(data.answer, { title: titulo });
                    const fileName = `${titulo.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}.pdf`;

                    const pdf = await MinioService.uploadPdfBuffer(pdfBuffer, fileName, userId, companyId);
                    pdfUrl = pdf.url;
                    pdfObject = pdf.objectName;
                } catch (pdfError: any) {
                    log.error('[ChatService] Erro ao gerar PDF', pdfError, { userId });
                }
            }

            // 8. Salvar resposta da IA (com fontes, PDF e tipo de peça, para reabrir a conversa completa)
            // Tipo de peça: o da resposta; se não der para saber, o pedido (quando a resposta é longa)
            const tipoResposta =
                LegalDocTypeDetector.detectFromAnswer(data.answer) ??
                (tipoPedido && String(data.answer ?? '').length > 800 ? tipoPedido : null);
            const mensagem = await ChatRepository.salvarMensagemIA(conversationId, data.answer, config.ia_model, {
                sources: data.sources || [],
                pdf_object: pdfObject,
                interaction_id: data.metadata?.interaction_id?.toString(),
                legal_doc_type: tipoResposta,
            });
            const messageId = mensagem.get('id') as string;

            // 9. Atualizar estatísticas
            try {
                await UserRepository.updateStats(
                    userId,
                    data.usage?.llm?.total_tokens || 0,
                    data.cost?.total?.brl || 0
                );
            } catch (statsError) {
                log.error('[ChatService] Erro ao atualizar estatísticas', statsError as Error, { userId });
            }

            // Pediu a peça já em Word ("gere uma contestação em word"): oferece o documento desta resposta
            const documentOffer = pedeWord
                ? await this.montarOferta(userId, conversationId, messageId)
                : null;

            return {
                answer: data.answer,
                sources: data.sources || [],
                interaction_id: data.metadata?.interaction_id?.toString() || "gerado-localmente",
                conversation_id: conversationId,
                pdf_url: pdfUrl,
                message_id: messageId,
                legal_doc_type: tipoResposta,
                document_offer: documentOffer,
                usage: {
                    llm: {
                        total_tokens: data.usage?.llm?.total_tokens || 0,
                        input_tokens: data.usage?.llm?.input_tokens || 0,
                        output_tokens: data.usage?.llm?.output_tokens || 0,
                        thoughts_tokens: data.usage?.llm?.thoughts_tokens
                    }
                },
                cost: {
                    total: {
                        brl: data.cost?.total?.brl || 0,
                        usd: data.cost?.total?.usd || 0
                    },
                    exchange_rate: {
                        usd_brl: data.cost?.exchange_rate?.usd_brl || 0
                    }
                },
                confidence: data.confidence,
                risk_level: data.risk_level
            };

        } catch (error: any) {
            // Erros de negócio (empresa suspensa, conversa de outro usuário...) seguem com o status certo
            if (error instanceof AppError) throw error;
            // 422 com explicação em texto (ex.: "Peças processuais ... ainda não são suportados"): repassa ao usuário
            const detalhe = error.response?.data?.detail;
            if (error.response?.status === 422 && typeof detalhe === 'string' && detalhe.trim()) {
                log.warn('[ChatService] RAG recusou o pedido', { userId, detail: detalhe });
                throw new RagRequestRejectedError(detalhe);
            }
            if (error.response) {
                log.error(`[ChatService] Erro da API do RAG (${error.response.status})`, error, { userId });
            } else {
                log.error('[ChatService] Falha na integração com o RAG', error, { userId });
            }
            throw new InternalServerError('Não foi possível processar a dúvida jurídica neste momento.', { originalError: error.message });
        }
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
            interaction_id: 'docx-offer',
            conversation_id: conversationId,
            pdf_url: null,
            message_id: mensagem.get('id') as string,
            legal_doc_type: null,
            document_offer: await this.montarOferta(userId, conversationId, origem),
        };
    }
}