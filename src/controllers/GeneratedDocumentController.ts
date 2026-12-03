import type { FastifyReply, FastifyRequest } from 'fastify'
import { GeneratedDocumentService, type GenerateInput, type ListQuery } from '../services/GeneratedDocumentService.js'
import { paginatedResponse, successResponse } from '../utils/response.js'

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

  static async list(request: FastifyRequest<{ Querystring: ListQuery }>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    const r = await GeneratedDocumentService.list(id, request.query)
    return reply.send(paginatedResponse(r.items, r.page, r.limit, r.total))
  }

  static async rename(request: FastifyRequest<{ Params: { id: string }; Body: { title: string } }>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    const data = await GeneratedDocumentService.rename(id, request.params.id, request.body.title)
    return reply.send(successResponse(data, 'Documento renomeado'))
  }

  static async remove(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    await GeneratedDocumentService.remove(id, request.params.id)
    return reply.status(204).send()
  }
}
