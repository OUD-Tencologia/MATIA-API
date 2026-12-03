/**
 * Documentos gerados na conversa (spec 001): aparecem em GET /:id/messages e são apagados
 * (registros + arquivos no MinIO) pelas duas rotas de exclusão de conversa.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import { minioStore } from './helpers/minioMock.js'
import conversationsRoutes from '../src/routes/conversationRoutes.js'
import chatRoutes from '../src/routes/chatRoutes.js'
import Conversation from '../src/models/conversation.js'
import Messages from '../src/models/messages.js'
import GeneratedDocument from '../src/models/GeneratedDocument.js'

async function conversaComDocumento(userId: string) {
  const c = await Conversation.create({ user_id: userId, title: 'C', is_favorite: false } as any)
  const id = c.get('id') as string
  const m = await Messages.create({ conversations_id: id, role: 'assistant', content: '# CONTESTAÇÃO\n\nTexto', metadata: { legal_doc_type: 'contestacao' } } as any)
  const key = `users/${userId}/generated/${id}.docx`
  minioStore.set(key, { buffer: Buffer.from('x'), contentType: 'docx' })
  const d = await GeneratedDocument.create({
    owner_id: userId,
    conversation_id: id,
    source_message_id: m.get('id') as string,
    template_name_snapshot: 'Modelo MATIA',
    title: 'Contestação',
    filename: 'contestacao.docx',
    legal_doc_type: 'contestacao',
    included_signature: false,
    storage_key: key,
    file_size: 1,
  } as any)
  return { id, messageId: m.get('id') as string, docId: d.get('id') as string, key }
}

describe('Documentos gerados nas conversas', () => {
  let conv: FastifyInstance
  let chat: FastifyInstance
  let a: Actors

  beforeAll(async () => {
    await sequelize.sync({ force: true })
    conv = await buildTestApp(conversationsRoutes, '/api/conversations')
    chat = await buildTestApp(chatRoutes, '/api')
    a = await createActors(conv)
  })

  afterAll(async () => {
    await conv.close()
    await chat.close()
    await sequelize.close()
  })

  it('GET /:id/messages traz os documentos de cada resposta e o tipo de peça', async () => {
    const c = await conversaComDocumento(a.userA.id)
    const res = await conv.inject({ method: 'GET', url: `/api/conversations/${c.id}/messages`, headers: a.userA.auth })
    expect(res.statusCode).toBe(200)
    const corpo = res.json()
    const lista = corpo.data?.messages ?? corpo.data ?? corpo.messages
    const msg = lista.find((m: any) => m.id === c.messageId)
    expect(msg.metadata.legal_doc_type).toBe('contestacao')
    expect(msg.documents).toHaveLength(1)
    expect(msg.documents[0]).toMatchObject({ id: c.docId, filename: 'contestacao.docx' })
    expect(msg.documents[0]).not.toHaveProperty('storage_key')
  })

  it('DELETE /api/conversations/:id apaga documentos e arquivos', async () => {
    const c = await conversaComDocumento(a.userA.id)
    const res = await conv.inject({ method: 'DELETE', url: `/api/conversations/${c.id}`, headers: a.userA.auth })
    expect(res.statusCode).toBeLessThan(300)
    expect(await GeneratedDocument.findByPk(c.docId)).toBeNull()
    expect(minioStore.has(c.key)).toBe(false)
    expect(await Messages.count({ where: { conversations_id: c.id } })).toBe(0)
  })

  it('DELETE /api/chat/conversation/:id usa o mesmo caminho', async () => {
    const c = await conversaComDocumento(a.userA.id)
    const res = await chat.inject({ method: 'DELETE', url: `/api/chat/conversation/${c.id}`, headers: a.userA.auth })
    expect(res.statusCode).toBeLessThan(300)
    expect(await GeneratedDocument.findByPk(c.docId)).toBeNull()
    expect(minioStore.has(c.key)).toBe(false)
  })

  it('outro usuário não apaga a conversa nem os arquivos', async () => {
    const c = await conversaComDocumento(a.userA.id)
    const res = await conv.inject({ method: 'DELETE', url: `/api/conversations/${c.id}`, headers: a.userB.auth })
    expect(res.statusCode).toBe(404)
    expect(await GeneratedDocument.findByPk(c.docId)).not.toBeNull()
    expect(minioStore.has(c.key)).toBe(true)
  })
})
