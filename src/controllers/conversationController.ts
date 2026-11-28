import type { FastifyRequest, FastifyReply } from 'fastify'
import type { ConversationAttributes } from '../models/conversation.js'
import { ConversationService } from '../services/ConversationService.js'
import {
  ValidationError,
  MissingFieldError,
  DocumentNotFoundError,
  InternalServerError,
  DataBaseError,
} from '../errors/errors.js'
import { ErrorCodes } from '../errors/errorCodes.js'
import { successResponse } from '../utils/response.js'
import cacheService from '../utils/cache.js'

interface CreateBody extends Omit<ConversationAttributes, 'id' | 'created_at' | 'updated_at'> {}
interface UpdateBody extends Partial<CreateBody> {}
interface Params { id: string }
interface ListQuery { page?: number; limit?: number; q?: string; favoritas?: boolean }

interface JwtUser {
  id: string
  role: string
  empresa_id: string | null
}

/** Campos que o dono pode alterar na própria conversa. */
const CAMPOS_EDITAVEIS = ['title', 'is_favorite'] as const

/**
 * Garante que a conversa pertence ao usuário logado (SUPER-ADMIN pode tudo).
 * Conversa de outro usuário responde 404, para não revelar que o ID existe.
 */
async function buscarConversaDoUsuario(id: string, user: JwtUser | undefined) {
  if (!user?.id) throw new DocumentNotFoundError()
  const conversa = await ConversationService.findById(id)
  if (conversa.user_id !== user.id && user.role !== 'SUPER-ADMIN') throw new DocumentNotFoundError()
  return conversa
}

// ─────────────────────────────────────────────
// CRUD original mantido
// ─────────────────────────────────────────────
export const createConversation = async (request: FastifyRequest) => {
  try {
    const payload = request.body as CreateBody
    if (!payload || Object.keys(payload).length === 0) throw new MissingFieldError()

    // Só o SUPER-ADMIN cria conversa em nome de outro usuário
    const user = request.user as JwtUser | undefined
    if (user?.id && user.role !== 'SUPER-ADMIN') payload.user_id = user.id

    const data = await ConversationService.create(payload)
    await cacheService.invalidatePrefix('conversations:')
    return successResponse(data, 'Conversa criada com sucesso')
  } catch (err: any) {
    if (err?.name === 'SequelizeValidationError') {
      throw new ValidationError('Dados inválidos', { code: ErrorCodes.VALIDATION_ERROR })
    }
    throw new InternalServerError('Erro ao criar a conversa', { code: ErrorCodes.CREATE_FAILED })
  }
}

export const getConversationById = async (request: FastifyRequest) => {
  const { id } = request.params as Params
  const data = await buscarConversaDoUsuario(id, request.user as JwtUser)
  return successResponse(data, 'Conversa encontrada com sucesso')
}

export const getConversation = async () => {
  try {
    const items = await cacheService.getOrSet(
        'conversations:all',
        async () => await ConversationService.findAll(),
        120
    )
    if (Array.isArray(items) && items.length === 0) {
      return successResponse([], 'Nenhuma conversa encontrada')
    }
    return successResponse(items, 'Listando todas as conversas')
  } catch (err: any) {
    throw new DataBaseError()
  }
}

export const updateConversation = async (request: FastifyRequest) => {
  const { id } = request.params as Params
  const user = request.user as JwtUser
  await buscarConversaDoUsuario(id, user)

  const body = (request.body ?? {}) as UpdateBody
  // Usuário comum só renomeia/favorita; não pode trocar dono nem empresa
  const payload =
    user.role === 'SUPER-ADMIN'
      ? body
      : Object.fromEntries(Object.entries(body).filter(([k]) => (CAMPOS_EDITAVEIS as readonly string[]).includes(k)))

  try {
    const data = await ConversationService.update(id, payload)
    await cacheService.del(`conversations:${id}`)
    await cacheService.del('conversations:all')
    return successResponse(data, 'Conversa atualizada com sucesso')
  } catch (err: any) {
    if (err?.name === 'SequelizeValidationError') {
      throw new ValidationError('Dados inválidos', { code: ErrorCodes.VALIDATION_ERROR })
    }
    throw new InternalServerError('Erro ao atualizar a conversa', { code: ErrorCodes.UPDATE_FAILED })
  }
}

export const deleteConversation = async (request: FastifyRequest) => {
  const { id } = request.params as Params
  await buscarConversaDoUsuario(id, request.user as JwtUser)
  try {
    await ConversationService.delete(id)
    await cacheService.del(`conversations:${id}`)
    await cacheService.del('conversations:all')
    return successResponse('Conversa deletada com sucesso')
  } catch (err: any) {
    throw new InternalServerError('Erro ao deletar a conversa')
  }
}

// ─────────────────────────────────────────────
// NOVO: Listar conversas do usuário autenticado
// GET /conversations/me?page=1&limit=20
// ─────────────────────────────────────────────
export const listMyConversations = async (
    request: FastifyRequest<{ Querystring: ListQuery }>,
    reply: FastifyReply
) => {
  try {
    const user = request.user as JwtUser
    if (!user?.id) return reply.status(401).send({ error: 'Não autenticado.' })

    const page = request.query.page || 1
    const limit = request.query.limit || 20

    const { q, favoritas } = request.query
    const result = await ConversationService.listMyConversations(user.id, page, limit, { q, favoritas })
    return successResponse(result, 'Conversas listadas com sucesso')
  } catch (err: any) {
    throw new DataBaseError()
  }
}

// ─────────────────────────────────────────────
// NOVO: Buscar mensagens de uma conversa
// GET /conversations/:id/messages?page=1&limit=50
// ─────────────────────────────────────────────
export const listConversationMessages = async (
    request: FastifyRequest<{ Params: Params; Querystring: ListQuery }>,
    reply: FastifyReply
) => {
  try {
    const user = request.user as JwtUser
    if (!user?.id) return reply.status(401).send({ error: 'Não autenticado.' })

    const { id } = request.params
    const page = request.query.page || 1
    const limit = request.query.limit || 50

    const result = await ConversationService.getMessages(id, user.id, page, limit)
    return successResponse(result, 'Mensagens listadas com sucesso')
  } catch (err: any) {
    if (err instanceof DocumentNotFoundError) {
      return reply.status(404).send({ error: 'Conversa não encontrada.' })
    }
    throw new DataBaseError()
  }
}

export default {
  createConversation,
  getConversationById,
  getConversation,
  updateConversation,
  deleteConversation,
  listMyConversations,
  listConversationMessages,
}