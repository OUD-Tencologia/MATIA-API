import type { FastifyRequest, FastifyReply } from 'fastify'
import { DocumentService } from '../services/DocumentService.js'
import { successResponse } from '../utils/response.js'
import { FileTooLargeError, UnauthorizedError, UnsupportedMediaTypeError, ValidationError } from '../errors/errors.js'
import { documentMaxBytes } from '../config/rag.js'
import { MIME_DO_TIPO, detectFileType, normalizeMime } from '../utils/fileSignature.js'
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
  const user = request.user as JwtUser
  if (!user?.id) throw new UnauthorizedError('Não autenticado.')

  // Chave antes de ler o arquivo: sem ela nada é processado
  const idempotencyKey = readIdempotencyKey(request.headers)

  const limite = documentMaxBytes()
  const data = await request.file({ limits: { fileSize: limite } })
  if (!data) throw new ValidationError('Nenhum arquivo enviado.')

  // Leitura em streaming, parando no limite (15.000.000 bytes): nada vai ao MinIO nem ao RAG
  const partes: Buffer[] = []
  try {
    for await (const parte of data.file) partes.push(parte as Buffer)
  } catch (err) {
    if ((err as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw new FileTooLargeError(limite, 'decimal')
    throw err
  }
  if (data.file.truncated) throw new FileTooLargeError(limite, 'decimal')

  const buffer = Buffer.concat(partes)
  if (!buffer.length) throw new ValidationError('O arquivo enviado está vazio.')
  if (buffer.length > limite) throw new FileTooLargeError(limite, 'decimal')

  // Tipo pelo conteúdo, conferido com o declarado (PDF com conteúdo de PNG é recusado)
  const tipo = detectFileType(buffer)
  const declarado = normalizeMime(data.mimetype)
  if (!tipo || MIME_DO_TIPO[tipo] !== declarado) {
    throw new UnsupportedMediaTypeError('Tipo de arquivo não suportado ou diferente do conteúdo. Envie PDF, TXT, PNG ou JPEG.')
  }

  const response = await DocumentService.uploadDocumento(
    { buffer, filename: data.filename, mimeType: MIME_DO_TIPO[tipo] },
    { conversation_id: request.query.conversation_id || null },
    user.id,
    { idempotencyKey, requestId: request.id }
  )
  const replay = response.operation.replayed
  return reply
    .status(replay ? 200 : 201)
    .send(successResponse(response, replay ? 'Documento já enviado' : 'Documento enviado e indexado com sucesso'))
}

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