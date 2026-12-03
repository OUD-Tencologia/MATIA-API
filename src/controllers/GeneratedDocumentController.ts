import type { FastifyReply, FastifyRequest } from 'fastify'
import { GeneratedDocumentService, type GenerateInput } from '../services/GeneratedDocumentService.js'
import { successResponse } from '../utils/response.js'

interface JwtUser {
  id: string
}

/** Traduz HTTP ↔ service; o dono vem sempre do token (Princípio III). */
export class GeneratedDocumentController {
  static async suggestion(
    request: FastifyRequest<{ Querystring: { conversation_id: string; message_id?: string } }>,
    reply: FastifyReply
  ) {
    const { id } = request.user as JwtUser
    const data = await GeneratedDocumentService.suggest(id, request.query.conversation_id, request.query.message_id)
    return reply.send(successResponse(data))
  }

  static async generate(request: FastifyRequest<{ Body: GenerateInput }>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    const data = await GeneratedDocumentService.generate(id, request.body)
    return reply.status(201).send(successResponse(data, 'Documento gerado'))
  }

  static async downloadUrl(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    const data = await GeneratedDocumentService.getDownloadUrl(id, request.params.id)
    return reply.send(successResponse(data))
  }
}
