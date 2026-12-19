/**
 * Geração de documentos DOCX a partir do chat (spec 001, US1; contracts/api.md §4).
 * Caminho ÚNICO de geração — usado pelo botão "Gerar Word" e pelo pedido por texto no chat.
 *
 *  suggest  → dados da janela de confirmação (respostas candidatas, título sugerido, templates...)
 *  generate → fecho + composição no template → MinIO → registro em generated_documents
 *  getDownloadUrl → URL temporária renovada
 *  list / rename / remove → "Meus Documentos" (US5)
 */
import { randomUUID } from 'node:crypto'
import type GeneratedDocument from '../models/GeneratedDocument.js'
import { ConversationRepository } from '../repositories/ConversationRepository.js'
import { DocumentTemplateRepository } from '../repositories/DocumentTemplateRepository.js'
import { GeneratedDocumentRepository } from '../repositories/GeneratedDocumentRepository.js'
import { SignatureRepository } from '../repositories/SignatureRepository.js'
import { UserRepository } from '../repositories/UserRepository.js'
import { ExternalServiceError, NoDocumentContentError, NotFoundError, TemplateCorruptedError, ValidationError } from '../errors/errors.js'
import { Logger } from '../utils/logger.js'
import { CompanyAccessGuard } from './CompanyAccessGuard.js'
import { MinioService } from './Minioservice.js'
import { formatSignatureLine } from './signatureFormat.js'
import { SignatureService, signatureImageExtent } from './SignatureService.js'
import { DEFAULT_TEMPLATE_NAME, getDefaultTemplate } from './docx/DefaultTemplate.js'
import { assembleDocument } from './docx/DocumentAssembler.js'
import { LegalDocTypeDetector, type LegalDocType } from './docx/LegalDocTypeDetector.js'
import { TemplateCompositionError } from './docx/TemplateComposer.js'
import { TitleSuggester } from './docx/TitleSuggester.js'

const log = new Logger()
const SIGNATURE_IMAGE_PLACEHOLDER = '__MATIA_IMG_signature__'
const MAX_CANDIDATOS = 5
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export interface GeneratedDocumentDTO {
  id: string
  title: string
  filename: string
  legal_doc_type: string | null
  template_id: string | null
  template_name_snapshot: string
  included_signature: boolean
  conversation_id: string
  source_message_id: string | null
  file_size: number
  created_at: Date
}

export interface LibraryItemDTO extends GeneratedDocumentDTO {
  conversation_title: string | null
}

export interface ListQuery {
  q?: string
  legal_doc_type?: string
  from?: string
  to?: string
  page?: number
  limit?: number
}

/** Data do filtro: "AAAA-MM-DD" (dia inteiro) ou data-hora ISO. `fimDoDia` torna o "até" inclusivo. */
function dataDoFiltro(valor: string | undefined, campo: string, fimDoDia: boolean): Date | undefined {
  if (!valor) return undefined
  const soData = /^\d{4}-\d{2}-\d{2}$/.test(valor)
  const d = new Date(soData ? `${valor}T00:00:00.000Z` : valor)
  if (Number.isNaN(d.getTime())) throw new ValidationError(`Data inválida em "${campo}".`, { field: campo })
  if (soData && fimDoDia) d.setUTCDate(d.getUTCDate() + 1)
  return d
}

export interface SuggestionDTO {
  candidates: Array<{ message_id: string; excerpt: string; legal_doc_type: string | null; created_at: Date }>
  selected_message_id: string
  suggested_title: string
  templates: Array<{ id: string; name: string; is_default: boolean }>
  default_template_id: string | null
  has_signature: boolean
  skip_confirmation: boolean
}

export interface GenerateInput {
  conversation_id: string
  message_id?: string | null
  title?: string | null
  /** ausente = padrão do usuário; null = Modelo MATIA */
  template_id?: string | null
  include_signature?: boolean
}

export interface GenerateResult {
  document: GeneratedDocumentDTO
  download_url: string
}

/** Tipo de peça da mensagem: o salvo no metadata ou detectado no texto (mensagens antigas). */
/**
 * Spec 007 (US6, T068): resposta que cita áudio de prova → uma linha "Documento anexo" por áudio
 * citado, no fim da peça. As citações vêm do verificador (metadata.audio_citations).
 */
export function anexosDeAudio(m: { metadata?: any }): string {
  const citacoes = Array.isArray(m.metadata?.audio_citations) ? (m.metadata.audio_citations as Array<{ audio_id?: string; original_name?: string }>) : []
  const nomes = [...new Map(citacoes.filter((c) => c.audio_id).map((c) => [c.audio_id, c.original_name || 'sem nome'])).values()]
  if (!nomes.length) return ''
  return '\n\n' + nomes.map((n) => `Documento anexo: Degravação do áudio "${n}".`).join('\n\n')
}

function tipoDaMensagem(m: any): LegalDocType | null {
  const salvo = m.metadata?.legal_doc_type
  if (LegalDocTypeDetector.isValid(salvo)) return salvo
  return LegalDocTypeDetector.detectFromAnswer(m.content)
}

function trecho(texto: string, max = 200): string {
  const limpo = texto.replace(/[#*_`>|]/g, '').replace(/\s+/g, ' ').trim()
  return limpo.length > max ? `${limpo.slice(0, max - 1)}…` : limpo
}

export class GeneratedDocumentService {
  static toDTO(doc: GeneratedDocument): GeneratedDocumentDTO {
    const d = doc.get({ plain: true }) as any
    return {
      id: d.id,
      title: d.title,
      filename: d.filename,
      legal_doc_type: d.legal_doc_type,
      template_id: d.template_id,
      template_name_snapshot: d.template_name_snapshot,
      included_signature: d.included_signature,
      conversation_id: d.conversation_id,
      source_message_id: d.source_message_id,
      file_size: d.file_size,
      created_at: d.created_at,
    }
  }

  /** Respostas candidatas da conversa do usuário e a selecionada por padrão (research.md R7). */
  private static async escolherOrigem(userId: string, conversationId: string, messageId?: string | null) {
    const conversa = await ConversationRepository.findOwned(conversationId, userId)
    if (!conversa) throw new NotFoundError('Conversa', conversationId)

    const candidatas = await ConversationRepository.findAssistantMessages(conversationId, MAX_CANDIDATOS)
    if (!candidatas.length) throw new NoDocumentContentError()

    let selecionada: any
    if (messageId) {
      selecionada = candidatas.find((m) => m.id === messageId)
      if (!selecionada) {
        const m = await ConversationRepository.findMessageInConversation(messageId, conversationId)
        if (!m || m.role !== 'assistant' || !String(m.content ?? '').trim()) throw new NotFoundError('Mensagem', messageId)
        selecionada = m
      }
    } else {
      selecionada = candidatas.find((m) => tipoDaMensagem(m)) ?? candidatas[0]
    }
    return { candidatas, selecionada }
  }

  /** Mensagem de origem para a oferta de Word no chat: a última peça, ou a última resposta. */
  static async findSourceMessageForOffer(conversationId: string | null | undefined, userId: string): Promise<string | null> {
    if (!conversationId) return null
    try {
      return (await this.escolherOrigem(userId, conversationId)).selecionada.id
    } catch {
      return null
    }
  }

  static async suggest(userId: string, conversationId: string, messageId?: string | null): Promise<SuggestionDTO> {
    const { candidatas, selecionada } = await this.escolherOrigem(userId, conversationId, messageId)
    const tipo = tipoDaMensagem(selecionada)
    const pergunta = await ConversationRepository.findQuestionBefore(conversationId, new Date(selecionada.created_at))
    const [templates, assinatura, skip] = await Promise.all([
      DocumentTemplateRepository.listForOwner(userId),
      SignatureRepository.findByOwner(userId),
      UserRepository.getDocxSkipConfirmation(userId),
    ])
    const padrao = templates.find((t) => t.get('is_default'))

    return {
      candidates: candidatas.map((m) => ({
        message_id: m.id,
        excerpt: trecho(String(m.content)),
        legal_doc_type: tipoDaMensagem(m),
        created_at: m.created_at,
      })),
      selected_message_id: selecionada.id,
      suggested_title: TitleSuggester.suggest({ legalDocType: tipo, answer: String(selecionada.content), question: pergunta }),
      templates: templates.map((t) => ({ id: t.get('id') as string, name: t.get('name') as string, is_default: !!t.get('is_default') })),
      default_template_id: padrao ? (padrao.get('id') as string) : null,
      has_signature: !!assinatura,
      skip_confirmation: skip,
    }
  }

  /** Template a usar: o informado (do dono — senão 404), o padrão do usuário, ou o Modelo MATIA. */
  private static async resolverTemplate(userId: string, templateId: string | null | undefined) {
    if (templateId === null) return { id: null, nome: DEFAULT_TEMPLATE_NAME, buffer: await getDefaultTemplate() }

    const template = templateId
      ? await DocumentTemplateRepository.findByIdForOwner(templateId, userId)
      : await DocumentTemplateRepository.findDefault(userId)
    if (!template) {
      // Template informado e inexistente (ou de outro usuário) → 404, sem cair no padrão
      if (templateId) throw new NotFoundError('Template', templateId)
      return { id: null, nome: DEFAULT_TEMPLATE_NAME, buffer: await getDefaultTemplate() }
    }
    try {
      return {
        id: template.get('id') as string,
        nome: template.get('name') as string,
        buffer: await MinioService.lerBuffer(template.get('storage_key') as string),
      }
    } catch (err) {
      log.error('[GeneratedDocumentService] Falha ao ler o template no MinIO', err as Error, { templateId: template.get('id') as string })
      throw new ExternalServiceError('armazenamento de arquivos', err as Error)
    }
  }

  static async generate(userId: string, input: GenerateInput): Promise<GenerateResult> {
    await CompanyAccessGuard.assertActive(userId)
    const { selecionada } = await this.escolherOrigem(userId, input.conversation_id, input.message_id)
    const tipo = tipoDaMensagem(selecionada)
    const conteudo = String(selecionada.content)

    let titulo = TitleSuggester.normalizeTitle(input.title)
    if (!titulo) {
      const pergunta = await ConversationRepository.findQuestionBefore(input.conversation_id, new Date(selecionada.created_at))
      titulo = TitleSuggester.suggest({ legalDocType: tipo, answer: conteudo, question: pergunta })
    }

    const r = await this.assembleAndStore(userId, {
      conversationId: input.conversation_id,
      sourceMessageId: selecionada.id,
      templateId: input.template_id,
      includeSignature: input.include_signature,
      title: titulo,
      markdown: conteudo + anexosDeAudio(selecionada),
      legalDocType: tipo,
    })
    return { document: r.document, download_url: r.download_url }
  }

  /**
   * Núcleo da geração (spec 001; reaproveitado pela degravação da spec 007): template + assinatura +
   * `assembleDocument` + MinIO + registro. Falha depois do upload remove o arquivo.
   * `used_default_layout` = sem template do usuário (usou o Modelo MATIA).
   */
  static async assembleAndStore(
    userId: string,
    p: {
      conversationId: string
      sourceMessageId: string | null
      templateId: string | null | undefined
      includeSignature: boolean | undefined
      title: string
      markdown: string
      legalDocType: string | null
      audioEvidenceId?: string | null
    }
  ): Promise<GenerateResult & { used_default_layout: boolean; included_signature: boolean }> {
    const [template, assinatura] = await Promise.all([
      this.resolverTemplate(userId, p.templateId),
      SignatureRepository.findByOwner(userId),
    ])
    const usarAssinatura = !!assinatura && p.includeSignature !== false
    const a = assinatura?.get({ plain: true }) as any
    const imagem = usarAssinatura && assinatura ? await SignatureService.loadImage(assinatura) : null

    let buffer: Buffer
    try {
      buffer = await assembleDocument({
        template: template.buffer,
        title: p.title,
        markdown: p.markdown,
        closing: {
          city: a?.city ?? null,
          closingText: usarAssinatura ? (a?.closing_text ?? null) : null,
          signature: usarAssinatura
            ? {
                displayName: a.display_name,
                formattedLine: formatSignatureLine(a),
                image: imagem ? { placeholder: SIGNATURE_IMAGE_PLACEHOLDER, ...signatureImageExtent(imagem.info) } : null,
              }
            : null,
        },
        images: imagem ? [{ placeholder: SIGNATURE_IMAGE_PLACEHOLDER, buffer: imagem.buffer, extension: imagem.info.type }] : [],
      })
    } catch (err) {
      if (err instanceof TemplateCompositionError) throw new TemplateCorruptedError()
      throw err
    }

    const id = randomUUID()
    const storageKey = `users/${userId}/generated/${id}.docx`
    await MinioService.uploadObjeto(storageKey, buffer, DOCX_MIME)

    let doc: GeneratedDocument
    try {
      doc = await GeneratedDocumentRepository.create({
        id,
        owner_id: userId,
        conversation_id: p.conversationId,
        source_message_id: p.sourceMessageId,
        template_id: template.id,
        template_name_snapshot: template.nome,
        title: p.title,
        filename: TitleSuggester.filename(p.title),
        legal_doc_type: p.legalDocType,
        included_signature: usarAssinatura,
        storage_key: storageKey,
        file_size: buffer.length,
        audio_evidence_id: p.audioEvidenceId ?? null,
      })
    } catch (err) {
      // Sem registro, o arquivo fica órfão: remove (falha na geração não cria registro)
      await MinioService.deleteObject(storageKey)
      throw err
    }

    log.info('[GeneratedDocumentService] Documento gerado', {
      userId,
      documentId: id,
      conversationId: p.conversationId,
      templateId: template.id,
      size: buffer.length,
    })
    const dto = this.toDTO(doc)
    const { url } = await MinioService.getPresignedUrl(storageKey, 900, dto.filename)
    return { document: dto, download_url: url, used_default_layout: template.id === null, included_signature: usarAssinatura }
  }

  static async getDownloadUrl(userId: string, documentId: string): Promise<{ url: string; expires_at: string }> {
    const doc = await GeneratedDocumentRepository.findByIdForOwner(documentId, userId)
    if (!doc) throw new NotFoundError('Documento', documentId)
    return MinioService.getPresignedUrl(doc.get('storage_key') as string, 900, doc.get('filename') as string)
  }

  /** Lista paginada de "Meus Documentos" (contracts/api.md §4). */
  static async list(userId: string, query: ListQuery) {
    const page = Math.max(1, Math.trunc(query.page ?? 1))
    const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 20)))
    const from = dataDoFiltro(query.from, 'from', false)
    const to = dataDoFiltro(query.to, 'to', true)
    if (from && to && from >= to) throw new ValidationError('O período informado é inválido.', { field: 'from' })
    const legalDocType = query.legal_doc_type || undefined
    if (legalDocType && !LegalDocTypeDetector.isGeneratedDocType(legalDocType)) {
      throw new ValidationError('Tipo de peça inválido.', { field: 'legal_doc_type' })
    }
    const { rows, count } = await GeneratedDocumentRepository.list(userId, { q: query.q, legalDocType, from, to, page, limit })
    const items: LibraryItemDTO[] = rows.map((d) => ({
      ...this.toDTO(d),
      conversation_title: ((d as any).conversation?.get?.('title') as string | undefined) ?? null,
    }))
    return { items, page, limit, total: count }
  }

  /** Renomeia: o novo título vale para os próximos downloads (recalcula o nome do arquivo). */
  static async rename(userId: string, documentId: string, title: unknown): Promise<GeneratedDocumentDTO> {
    await CompanyAccessGuard.assertActive(userId)
    const doc = await GeneratedDocumentRepository.findByIdForOwner(documentId, userId)
    if (!doc) throw new NotFoundError('Documento', documentId)
    const titulo = TitleSuggester.normalizeTitle(typeof title === 'string' ? title : null)
    if (!titulo) throw new ValidationError('Informe o título do documento.', { field: 'title' })
    await doc.update({ title: titulo, filename: TitleSuggester.filename(titulo) })
    return this.toDTO(doc)
  }

  /** Exclui o registro e o arquivo no MinIO. */
  static async remove(userId: string, documentId: string): Promise<void> {
    await CompanyAccessGuard.assertActive(userId)
    const doc = await GeneratedDocumentRepository.findByIdForOwner(documentId, userId)
    if (!doc) throw new NotFoundError('Documento', documentId)
    const key = doc.get('storage_key') as string
    await doc.destroy()
    try {
      await MinioService.deleteObject(key)
    } catch (err) {
      // O registro já saiu; o arquivo órfão não impede a exclusão para o usuário
      log.error('[GeneratedDocumentService] Falha ao remover o arquivo do MinIO', err as Error, { userId, documentId })
    }
    log.info('[GeneratedDocumentService] Documento excluído', { userId, documentId })
  }

  /** Documentos da conversa agrupados pela mensagem de origem (para GET /conversations/:id/messages). */
  static async listByMessage(conversationId: string, userId: string): Promise<Map<string, GeneratedDocumentDTO[]>> {
    const docs = await GeneratedDocumentRepository.listByConversation(conversationId, userId)
    const mapa = new Map<string, GeneratedDocumentDTO[]>()
    for (const d of docs) {
      const dto = this.toDTO(d)
      if (!dto.source_message_id) continue
      mapa.set(dto.source_message_id, [...(mapa.get(dto.source_message_id) ?? []), dto])
    }
    return mapa
  }

  /** Remove os documentos de uma conversa (registros e arquivos). Dono já validado pelo chamador. */
  static async removeAllForConversation(conversationId: string): Promise<void> {
    const docs = await GeneratedDocumentRepository.listAllByConversation(conversationId)
    await Promise.all(docs.map((d) => MinioService.deleteObject(d.get('storage_key') as string)))
    await GeneratedDocumentRepository.destroyByIds(docs.map((d) => d.get('id') as string))
  }
}
