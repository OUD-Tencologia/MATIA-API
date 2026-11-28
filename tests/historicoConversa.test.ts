import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { FastifyRequest } from 'fastify'

// Sem MinIO nos testes: o serviço só gera URL de PDF a partir do objeto salvo
vi.mock('../src/services/Minioservice.js', () => ({
  MinioService: {
    gerarUrlTemporaria: vi.fn(async (obj: string) => `https://minio.teste/${obj}?assinada`),
  },
}))

import sequelize from './helpers/registerAllModels.js'
import { createProfile } from './helpers/createTestProfile.js'
import Conversation from '../src/models/conversation.js'
import Messages from '../src/models/messages.js'
import { ConversationRepository } from '../src/repositories/ConversationRepository.js'
import { ConversationService } from '../src/services/ConversationService.js'
import { ChatService } from '../src/services/ChatService.js'

describe('Histórico de conversas', () => {
  let userId: string
  let conversaId: string

  beforeAll(async () => {
    await sequelize.sync({ force: true })
    const perfil = await createProfile({
      body: {
        nome: 'Usuária Histórico',
        email: 'historico@email.com',
        cpf: '52998224725',
        telefone: '11988887777',
        data_nascimento: '1995-05-15',
        profile_password: 'password123',
      },
    } as FastifyRequest)
    userId = perfil.data.id

    const conversa = await Conversation.create({
      user_id: userId,
      title: 'ICMS sobre energia',
      is_favorite: false,
      last_message_at: new Date(),
    } as any)
    conversaId = conversa.get('id') as string
    await Conversation.create({
      user_id: userId,
      title: 'Licitação municipal',
      is_favorite: true,
      last_message_at: new Date(),
    } as any)

    // 60 mensagens alternando pergunta/resposta, com horários crescentes
    const base = Date.now() - 60_000
    for (let i = 0; i < 60; i++) {
      await Messages.create({
        conversations_id: conversaId,
        role: i % 2 === 0 ? 'user' : 'assistant',
        content: `mensagem ${i}`,
        metadata: i === 59 ? { pdf_object: 'pdfs/x/y.pdf', sources: [{ titulo: 'Lei X' }] } : {},
        created_at: new Date(base + i * 1000),
      } as any)
    }
  })

  afterAll(async () => {
    await sequelize.close()
  })

  it('a página 1 traz as mensagens MAIS RECENTES, em ordem cronológica', async () => {
    const res = await ConversationRepository.findMessagesByConversation(conversaId, userId, 1, 50)
    expect(res!.total).toBe(60)
    expect(res!.messages).toHaveLength(50)
    expect(res!.messages[0].content).toBe('mensagem 10')
    expect(res!.messages[49].content).toBe('mensagem 59')
  })

  it('a página 2 traz as mensagens anteriores', async () => {
    const res = await ConversationRepository.findMessagesByConversation(conversaId, userId, 2, 50)
    expect(res!.messages.map((m: any) => m.content)).toEqual(
      Array.from({ length: 10 }, (_, i) => `mensagem ${i}`)
    )
  })

  it('reabrir a conversa devolve fontes e uma URL nova para o PDF', async () => {
    const res: any = await ConversationService.getMessages(conversaId, userId, 1, 50)
    const ultima = res.messages[49]
    expect(ultima.metadata.sources).toEqual([{ titulo: 'Lei X' }])
    expect(ultima.pdf_url).toBe('https://minio.teste/pdfs/x/y.pdf?assinada')
  })

  it('filtra as conversas por título e por favoritas', async () => {
    const busca = await ConversationRepository.findAllByUser(userId, 1, 20, { q: 'icms' })
    expect(busca.data.map((c: any) => c.title)).toEqual(['ICMS sobre energia'])

    const favoritas = await ConversationRepository.findAllByUser(userId, 1, 20, { favoritas: true })
    expect(favoritas.data.map((c: any) => c.title)).toEqual(['Licitação municipal'])
  })

  describe('contexto enviado à IA (chat_history)', () => {
    it('envia as últimas N mensagens em ordem, no formato { role, content }', async () => {
      const historico = await ChatService.montarHistorico(conversaId, userId)
      expect(historico).toHaveLength(10)
      expect(historico[0]).toEqual({ role: 'user', content: 'mensagem 50' })
      expect(historico[9]).toEqual({ role: 'assistant', content: 'mensagem 59' })
    })

    it('conversa nova ou de outro usuário não leva histórico', async () => {
      expect(await ChatService.montarHistorico(null, userId)).toEqual([])
      expect(await ChatService.montarHistorico(conversaId, '11111111-1111-1111-1111-111111111111')).toEqual([])
    })

    it('ignora mensagens vazias (o RAG recusaria a pergunta inteira)', async () => {
      await Messages.create({
        conversations_id: conversaId,
        role: 'assistant',
        content: '   ',
        created_at: new Date(Date.now() + 1000),
      } as any)
      const historico = await ChatService.montarHistorico(conversaId, userId)
      expect(historico.every((m) => m.content.length > 0)).toBe(true)
    })

    it('corta mensagens muito longas', async () => {
      await Messages.create({
        conversations_id: conversaId,
        role: 'assistant',
        content: 'x'.repeat(5000),
        created_at: new Date(Date.now() + 2000),
      } as any)
      const historico = await ChatService.montarHistorico(conversaId, userId)
      expect(historico.at(-1)!.content).toHaveLength(2000)
    })
  })
})
