import type { FastifyReply, FastifyRequest } from 'fastify'
import { TextSnippetService, parseScope } from '../services/TextSnippetService.js'
import { successResponse } from '../utils/response.js'

type ComId = FastifyRequest<{ Params: { id: string } }>
type Lista = FastifyRequest<{ Querystring: { kind?: 'snippet' | 'shortcut'; category?: string; q?: string; scope?: string } }>
type Corpo = FastifyRequest<{ Body: Record<string, unknown> }>
const dono = (r: FastifyRequest) => (r.user as { id: string }).id

/** /api/text-snippets — o dono vem sempre do token. */
export class TextSnippetController {
  static async list(request: Lista, reply: FastifyReply) {
    const { kind, category, q, scope } = request.query
    return reply.send(successResponse(await TextSnippetService.list(dono(request), { kind, category, q, scope: parseScope(scope) })))
  }

  static async categories(request: FastifyRequest, reply: FastifyReply) {
    return reply.send(successResponse(await TextSnippetService.categories(dono(request))))
  }

  static async create(request: Corpo, reply: FastifyReply) {
    const { scope, ...dados } = request.body ?? {}
    return reply.status(201).send(successResponse(await TextSnippetService.create(dono(request), dados, scope ?? 'mine'), 'Texto salvo'))
  }

  static async update(request: ComId & Corpo, reply: FastifyReply) {
    const { scope: _ignorado, ...dados } = request.body ?? {}
    return reply.send(successResponse(await TextSnippetService.update(dono(request), request.params.id, dados), 'Texto atualizado'))
  }

  static async duplicate(request: ComId, reply: FastifyReply) {
    return reply.status(201).send(successResponse(await TextSnippetService.duplicate(dono(request), request.params.id), 'Cópia criada'))
  }

  static async remove(request: ComId, reply: FastifyReply) {
    await TextSnippetService.remove(dono(request), request.params.id)
    return reply.status(204).send()
  }
}
