import axios from 'axios'
import FormData from 'form-data'
import { CompanyAccessGuard } from './CompanyAccessGuard.js'
import { AppError } from '../errors/appError.js'
import { DocumentRepository } from '../repositories/DocumentRepository.js'
import { MinioService } from "../services/Minioservice.js"
import { PdfService } from "../services/PdfService.js"
import { BusinessRuleError, InternalServerError, NotFoundError } from '../errors/errors.js'
import { ConversationRepository } from '../repositories/ConversationRepository.js'
import Messages from '../models/messages.js'
import type RagOperation from '../models/RagOperation.js'
import { RagOperationRepository } from '../repositories/RagOperationRepository.js'
import { RagClient } from './rag/RagClient.js'
import { runAskFlow, failAfterCall } from './rag/askFlow.js'
import { billingDaOperacao, extractBilling, publicCost, validationOf } from './rag/ragMetadata.js'
import { requestFingerprint } from '../utils/idempotencyKey.js'
import type { AskOptions } from './ChatService.js'
import { Logger } from '../utils/logger.js'

const log = new Logger()
import type { UploadDocumentDTO, AskDocumentDTO, UploadDocumentResponseDTO, AskDocumentResponseDTO } from '../dtos/DocumentDTO.js'
import * as http from 'node:http'
import { ragBaseUrl } from '../config/rag.js'
import * as https from 'node:https'


const httpAgents = {
    httpAgent: new http.Agent({ keepAlive: true }),
    httpsAgent: new https.Agent({ keepAlive: true }),
}

export class DocumentService {

    // ─────────────────────────────────────────────
    // 1. UPLOAD DE DOCUMENTO
    // ─────────────────────────────────────────────
    static async uploadDocumento(
        fileBuffer: Buffer,
        originalName: string,
        mimeType: string,
        fileSize: number,
        dto: UploadDocumentDTO,
        userId: string
    ): Promise<UploadDocumentResponseDTO> {
        try {
            // Ordem (spec 003, FR-021): empresa ativa → posse da conversa → armazenamento/RAG
            const { companyId } = await CompanyAccessGuard.assertActive(userId)
            if (dto.conversation_id && !(await ConversationRepository.findOwned(dto.conversation_id, userId))) {
                throw new NotFoundError('Conversa', dto.conversation_id)
            }

            const minioPath = await MinioService.uploadBuffer(fileBuffer, originalName, mimeType, userId, companyId)
            console.log(`[DocumentService] Arquivo salvo no MinIO: ${minioPath}`)

            const form = new FormData()
            form.append('file', fileBuffer, { filename: originalName, contentType: mimeType })
            form.append('company_id', companyId || 'matia-super-admin')
            form.append('user_id', userId)
            form.append('title', originalName)

            const ragResponse = await axios.post(`${ragBaseUrl()}/documents/upload`, form, {
                headers: {
                    ...form.getHeaders(),
                    'X-API-Key': process.env['MATIA_RAG_API_KEY'],
                },
                proxy: false,
                ...httpAgents,
            })

            const ragData = ragResponse.data
            const ragDocumentId: string = ragData.document_id

            const { documentoId, conversationId } = await DocumentRepository.salvarDocumento(
                userId,
                companyId,
                ragDocumentId,
                originalName,
                mimeType,
                fileSize,
                dto.conversation_id || null,
                minioPath
            )

            console.log(`[DocumentService] Documento indexado. RAG ID: ${ragDocumentId}, MinIO: ${minioPath}, Conversa: ${conversationId}`)

            return {
                document_id: documentoId,
                rag_document_id: ragDocumentId,
                filename: ragData.filename,
                status: ragData.status,
                chunks_created: ragData.chunks_created,
                conversation_id: conversationId,
                usage: {
                    embedding: {
                        total_tokens: ragData.metadata?.usage?.embedding?.total_tokens || 0,
                    },
                },
                cost: {
                    total: {
                        brl: ragData.metadata?.cost?.total?.brl || 0,
                        usd: ragData.metadata?.cost?.total?.usd || 0,
                    },
                },
            }

        } catch (error: any) {
            if (error instanceof AppError) throw error
            if (error.response) {
                console.error(`[DocumentService] Erro do RAG no upload (${error.response.status}):`, JSON.stringify(error.response.data))
            } else {
                console.error('[DocumentService] Falha no upload:', error.message || error)
            }
            throw new InternalServerError('Não foi possível processar o documento neste momento.', { originalError: error.message })
        }
    }

    // ─────────────────────────────────────────────
    // 2. PERGUNTA SOBRE DOCUMENTO(S) — operação idempotente (spec 003, US1)
    // ─────────────────────────────────────────────
    static async askDocumento(dto: AskDocumentDTO, userId: string, opts: AskOptions): Promise<AskDocumentResponseDTO> {
        // Ordem (spec 003, FR-021): empresa ativa → posse da conversa → operação → RAG
        const { companyId } = await CompanyAccessGuard.assertActive(userId)

        // Conversa de outro usuário (ou inexistente): 404 sem revelar se ela existe
        if (!(await ConversationRepository.findOwned(dto.conversation_id, userId))) {
            throw new NotFoundError('Conversa', dto.conversation_id)
        }

        const documentos = (await DocumentRepository.buscarDocumentosDaConversa(dto.conversation_id, userId)) ?? []
        if (!documentos.length) {
            throw new BusinessRuleError('Nenhum documento encontrado nesta conversa para responder a pergunta.')
        }

        const isPdf = PdfService.isPdfRequest(dto.question)
        const pedido = { conversation_id: dto.conversation_id, response_style: dto.response_style ?? null }
        const fingerprint = requestFingerprint('document_ask', { question: dto.question, ...pedido })

        const resultado = await runAskFlow({
            kind: 'document_ask',
            userId,
            companyId,
            idempotencyKey: opts.idempotencyKey,
            requestId: opts.requestId,
            question: dto.question,
            conversationId: dto.conversation_id,
            fingerprint,
            clientRequest: pedido,
            buildBody: async (config) => ({
                question: dto.question,
                document_ids: documentos.map((d) => d.ragDocumentId),
                include_sources: true,
                top_k: 6,
                ia: config.ia,
                ia_model: config.ia_model,
                response_style: dto.response_style || 'equilibrada',
            }),
            call: (corpo, ctx, chave) => RagClient.documentsAsk(corpo, ctx, chave),
        })

        const paraLocal = fontesComIdLocal(documentos)
        if (resultado.mode === 'replay') return montarReplayDocumental(resultado.op, dto.conversation_id)

        const { op, data, body } = resultado
        try {
            const resposta = String(data['answer'] ?? '')

            let pdfUrl: string | null = null
            let pdfObject: string | null = null
            if (isPdf) {
                try {
                    const titulo = PdfService.getTitleFromQuestion(dto.question)
                    const pdfBuffer = await PdfService.generateFromText(resposta, { title: titulo })
                    const fileName = `${titulo.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}.pdf`
                    const pdf = await MinioService.uploadPdfBuffer(pdfBuffer, fileName, userId, companyId)
                    pdfUrl = pdf.url
                    pdfObject = pdf.objectName
                } catch (pdfError) {
                    log.error('[DocumentService] Erro ao gerar PDF', pdfError as Error, { userId })
                }
            }

            const billing = extractBilling(data)
            const validacao = validationOf(data)
            // Fontes já com o ID local do documento (o ID do RAG não sai do servidor)
            const fontes = paraLocal(data['sources'])

            const messageId = await RagOperationRepository.completeAsk(op.id, userId, {
                conversationId: dto.conversation_id,
                content: resposta,
                iaModel: String(body['ia_model'] ?? ''),
                extra: {
                    sources: fontes,
                    pdf_object: pdfObject,
                    interaction_id: billing.interactionId,
                    ...validacao,
                },
            }, billing)

            if (!messageId) {
                return montarReplayDocumental((await RagOperationRepository.findById(op.id))!, dto.conversation_id)
            }

            return {
                answer: resposta,
                conversation_id: dto.conversation_id,
                message_id: messageId,
                interaction_id: billing.interactionId,
                sources: fontes,
                pdf_url: pdfUrl,
                operation: { id: op.id, status: 'completed', replayed: false },
                usage: billing.usage,
                cost: publicCost(billing),
                ...validacao,
            }
        } catch (err) {
            return failAfterCall(op, err)
        }
    }
}

/** Troca o `document_id` do RAG pelo ID local nas fontes documentais (FR-019). */
function fontesComIdLocal(documentos: Array<{ id: string; ragDocumentId: string; nome: string }>) {
    const porIdRag = new Map(documentos.map((d) => [d.ragDocumentId, d]))
    return (fontes: unknown): AskDocumentResponseDTO['sources'] => {
        if (!Array.isArray(fontes)) return []
        return fontes.map((f: any) => {
            const local = porIdRag.get(String(f?.document_id ?? ''))
            return {
                document_id: local?.id ?? null,
                filename: f?.filename ?? local?.nome ?? null,
                trecho: String(f?.trecho ?? ''),
                score: typeof f?.score === 'number' ? f.score : null,
                page_start: f?.page_start ?? null,
                page_end: f?.page_end ?? null,
            }
        })
    }
}

/** Resultado de uma pergunta documental já concluída, sem chamar o RAG nem contar consumo de novo. */
async function montarReplayDocumental(op: RagOperation, conversationId: string): Promise<AskDocumentResponseDTO> {
    const mensagem = op.assistant_message_id ? await Messages.findByPk(op.assistant_message_id) : null
    const meta = (mensagem?.get('metadata') ?? {}) as Record<string, any>
    const pdfUrl = meta['pdf_object']
        ? await MinioService.gerarUrlTemporaria(meta['pdf_object'], 3600).catch(() => null)
        : null
    return {
        answer: String(mensagem?.get('content') ?? ''),
        conversation_id: conversationId,
        message_id: (mensagem?.get('id') as string | undefined) ?? undefined,
        interaction_id: op.rag_interaction_id,
        sources: meta['sources'] ?? [],
        pdf_url: pdfUrl,
        operation: { id: op.id, status: 'completed', replayed: true },
        usage: op.usage,
        cost: publicCost(billingDaOperacao(op)),
        confidence: meta['confidence'] ?? null,
        validation_status: meta['validation_status'] ?? null,
        risk_level: meta['risk_level'] ?? null,
    }
}
