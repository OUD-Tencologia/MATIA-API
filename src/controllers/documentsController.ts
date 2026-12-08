import type { FastifyRequest, FastifyReply } from 'fastify'
import { DocumentService } from '../services/DocumentService.js'
import { successResponse } from '../utils/response.js'
import { UnauthorizedError, ValidationError } from '../errors/errors.js'
import { readIdempotencyKey } from '../utils/idempotencyKey.js'
import type { AskDocumentDTO, UploadDocumentDTO } from '../dtos/DocumentDTO.js'

interface JwtUser {
  id: string
  role: string
  empresa_id: string | null
}

// ─────────────────────────────────────────────
// NOVO: Upload de documento para o RAG
// POST /documents/upload (multipart/form-data)
// ─────────────────────────────────────────────
export const uploadDocument = async (
    request: FastifyRequest<{ Querystring: UploadDocumentDTO }>,
    reply: FastifyReply
) => {
  try {
    const user = request.user as JwtUser
    if (!user?.id) return reply.status(401).send({ error: 'Não autenticado.' })

    const data = await request.file()
    if (!data) return reply.status(400).send({ error: 'Nenhum arquivo enviado.' })

    const tiposPermitidos = ['application/pdf', 'text/plain', 'image/png', 'image/jpeg']
    if (!tiposPermitidos.includes(data.mimetype)) {
      return reply.status(415).send({ error: 'Tipo de arquivo não suportado. Permitidos: PDF, TXT, PNG, JPEG.' })
    }

    const chunks: Buffer[] = []
    for await (const chunk of data.file) chunks.push(chunk)
    const fileBuffer = Buffer.concat(chunks)

    if (!fileBuffer.length) return reply.status(400).send({ error: 'O arquivo enviado está vazio.' })

    const dto: UploadDocumentDTO = {
      conversation_id: request.query.conversation_id || null,
    }

    const response = await DocumentService.uploadDocumento(
        fileBuffer,
        data.filename,
        data.mimetype,
        fileBuffer.length,
        dto,
        user.id
    )


    return reply.status(201).send(successResponse(response, 'Documento enviado e indexado com sucesso'))
  } catch (err: any) {
    console.error('[DocumentController] Erro no upload:', err.message)
    const statusCode = err.statusCode || 500
    return reply.status(statusCode).send({ error: err.message || 'Erro ao processar o documento.' })
  }
}

// ─────────────────────────────────────────────
// NOVO: Pergunta sobre documento(s) da conversa
// POST /documents/ask
// ─────────────────────────────────────────────
export const askDocument = async (
    request: FastifyRequest<{ Body: AskDocumentDTO }>,
    reply: FastifyReply
) => {
  const user = request.user as JwtUser
  if (!user?.id) throw new UnauthorizedError('Não autenticado.')

  const dto = request.body
  if (!dto.question?.trim()) throw new ValidationError('A pergunta não pode estar vazia.')

  // Erros (inclusive os do RAG, com a operação anexada) seguem para o errorHandler central
  const idempotencyKey = readIdempotencyKey(request.headers)
  const response = await DocumentService.askDocumento(dto, user.id, { idempotencyKey, requestId: request.id })
  return reply.status(200).send(successResponse(response, 'Resposta gerada com sucesso'))
}

export default {
  uploadDocument,
  askDocument,
}