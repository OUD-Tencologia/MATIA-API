import { AudioEvidenceService } from './audio/AudioEvidenceService.js'
import { AUDIO_CITATION_INSTRUCTION, verifyAudioCitations } from './audio/AudioCitationVerifier.js'
import type { Transaction } from 'sequelize'
import { createHash } from 'node:crypto'
import { CompanyAccessGuard } from './CompanyAccessGuard.js'
import { DocumentRepository } from '../repositories/DocumentRepository.js'
import { MinioService } from "../services/Minioservice.js"
import { PdfService } from "../services/PdfService.js"
import { BusinessRuleError, NotFoundError } from '../errors/errors.js'
import { ConversationRepository } from '../repositories/ConversationRepository.js'
import Messages from '../models/messages.js'
import type RagOperation from '../models/RagOperation.js'
import { RagOperationRepository } from '../repositories/RagOperationRepository.js'
import { RagClient, type RagJson } from './rag/RagClient.js'
import { RagOperationService } from './rag/RagOperationService.js'
import Documents from '../models/documents.js'
import sequelize from '../db.js'
import { runAskFlow, failAfterCall } from './rag/askFlow.js'
import { billingDaOperacao, extractBilling, publicCost, validationOf } from './rag/ragMetadata.js'
import { requestFingerprint } from '../utils/idempotencyKey.js'
import type { AskOptions } from './ChatService.js'
import { Logger } from '../utils/logger.js'

const log = new Logger()
import type { UploadDocumentDTO, AskDocumentDTO, UploadDocumentResponseDTO, AskDocumentResponseDTO } from '../dtos/DocumentDTO.js'

export class DocumentService {

    // ─────────────────────────────────────────────
    // 1. UPLOAD DE DOCUMENTO — operação idempotente (spec 003, US4)
    //    empresa ativa → posse da conversa → operação → RAG → MinIO → banco (transação)
    //    O RAG vem ANTES do MinIO: recusa do RAG não deixa objeto no armazenamento. Falha depois
    //    do MinIO remove o objeto (compensação).
    // ─────────────────────────────────────────────
    static async uploadDocumento(arquivo: ArquivoEnviado, dto: UploadDocumentDTO, userId: string, opts: AskOptions): Promise<UploadDocumentResponseDTO> {
        const { companyId } = await CompanyAccessGuard.assertActive(userId)
        const conversaInformada = dto.conversation_id || null
        if (conversaInformada && !(await ConversationRepository.findOwned(conversaInformada, userId))) {
            throw new NotFoundError('Conversa', conversaInformada)
        }

        const fingerprint = requestFingerprint('upload', {
            sha256: createHash('sha256').update(arquivo.buffer).digest('hex'),
            filename: arquivo.filename,
            mime: arquivo.mimeType,
            conversation_id: conversaInformada,
        })

        let inicio = await RagOperationService.begin('upload', userId, opts.idempotencyKey, fingerprint)
        if (inicio.mode === 'replay') return montarReplayUpload(inicio.op)

        let op: RagOperation
        if (inicio.mode === 'new') {
            const criada = await RagOperationRepository.create({
                idempotencyKey: opts.idempotencyKey,
                kind: 'upload',
                userId,
                companyId,
                conversationId: conversaInformada,
                fingerprint,
                ragRequest: null,
            })
            if (criada) {
                op = criada
            } else {
                const existente = await RagOperationRepository.findByKey(userId, 'upload', opts.idempotencyKey)
                inicio = await RagOperationService.decidir(existente!, fingerprint)
                if (inicio.mode === 'replay') return montarReplayUpload(inicio.op)
                if (inicio.mode !== 'resend') throw new Error('Estado inesperado da operação de upload.')
                op = inicio.op
            }
        } else {
            op = inicio.op
        }

        // 1) RAG (nada gravado ainda: recusa não deixa resíduo)
        let ragData: RagJson
        try {
            ragData = await RagClient.documentsUpload(
                { buffer: arquivo.buffer, filename: arquivo.filename, mimeType: arquivo.mimeType },
                { userId, companyId, requestId: opts.requestId },
                arquivo.filename
            )
        } catch (err) {
            return RagOperationService.fail(op, err)
        }

        const ragDocumentId = String(ragData['document_id'] ?? '')
        const billing = extractBilling(ragData)
        let objeto: string | null = null
        try {
            if (!ragDocumentId) throw new Error('O RAG não devolveu document_id.')

            // 2) MinIO
            objeto = await MinioService.uploadBuffer(arquivo.buffer, arquivo.filename, arquivo.mimeType, userId, companyId)

            // 3) Banco: documento + vínculo + conclusão da operação + consumo, juntos
            const resultado = await sequelize.transaction(async (transaction: Transaction) => {
                const { documentoId, conversationId } = await DocumentRepository.salvarDocumento(
                    userId, companyId, ragDocumentId, arquivo.filename, arquivo.mimeType, arquivo.buffer.length,
                    conversaInformada, objeto!, transaction
                )
                const concluiu = await RagOperationRepository.completeUpload(op.id, userId, documentoId, conversationId, billing, transaction)
                if (!concluiu) throw new UploadJaConcluido()
                return { documentoId, conversationId }
            })

            log.info('[DocumentService] documento indexado', { operationId: op.id, documentId: resultado.documentoId })
            return {
                document_id: resultado.documentoId,
                filename: String(ragData['filename'] ?? arquivo.filename),
                status: String(ragData['status'] ?? 'completo'),
                chunks_created: typeof ragData['chunks_created'] === 'number' ? (ragData['chunks_created'] as number) : null,
                conversation_id: resultado.conversationId,
                operation: { id: op.id, status: 'completed', replayed: false },
                usage: billing.usage,
                cost: publicCost(billing),
            }
        } catch (err) {
            // Compensação: nada no banco aponta para o objeto → remove
            if (objeto) {
                await MinioService.deletar(objeto).catch((e) =>
                    log.error('[DocumentService] não foi possível remover o objeto órfão', e as Error, { operationId: op.id })
                )
            }
            if (err instanceof UploadJaConcluido) {
                return montarReplayUpload((await RagOperationRepository.findById(op.id))!)
            }
            return failAfterCall(op, err)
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

        // Spec 007 (US6): áudios revisados da conversa → instrução de citação e conferência das citações
        const audios = await AudioEvidenceService.citationAudiosForConversation(dto.conversation_id, userId)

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
                // A instrução vai só ao RAG: a pergunta gravada e o fingerprint continuam os do usuário
                question: audios.length ? `${dto.question}\n\n${AUDIO_CITATION_INSTRUCTION}` : dto.question,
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
            const verificada = verifyAudioCitations(String(data['answer'] ?? ''), audios)
            const resposta = verificada.text
            const citacoesDeAudio = audios.length
                ? { audio_citations: verificada.citations, audio_citation_warnings: verificada.warnings }
                : {}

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
                    ...citacoesDeAudio,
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
                ...citacoesDeAudio,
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
        ...(meta['audio_citations'] ? { audio_citations: meta['audio_citations'], audio_citation_warnings: meta['audio_citation_warnings'] ?? [] } : {}),
    }
}

/** Arquivo do upload já lido e validado (tamanho e tipo pelo conteúdo). */
export interface ArquivoEnviado {
    buffer: Buffer
    filename: string
    /** MIME do tipo DETECTADO pelo conteúdo */
    mimeType: string
}

/** Outra requisição concluiu o mesmo upload antes desta (desfaz a transação desta). */
class UploadJaConcluido extends Error {}

/** Resultado de um upload já concluído, sem chamar o RAG nem gravar de novo. */
async function montarReplayUpload(op: RagOperation): Promise<UploadDocumentResponseDTO> {
    const doc = op.document_id ? await Documents.findByPk(op.document_id) : null
    return {
        document_id: op.document_id as string,
        filename: String(doc?.get('original_name') ?? ''),
        status: String(doc?.get('status') ?? 'completo'),
        chunks_created: null,
        conversation_id: op.conversation_id as string,
        operation: { id: op.id, status: 'completed', replayed: true },
        usage: op.usage,
        cost: publicCost(billingDaOperacao(op)),
    }
}
