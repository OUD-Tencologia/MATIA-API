import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', () => ({
  MinioService: {
    lerObjeto: vi.fn(async () => {
      throw new Error('não existe')
    }),
  },
}))
vi.mock('../src/models/LlmConfig.js', () => ({ default: { findOne: vi.fn(async () => null) } }))

import { TranscriptionService } from '../src/services/TranscriptionService.js'
import { AvatarService, ARQUIVO_AVATAR } from '../src/services/AvatarService.js'
import { AvatarController } from '../src/controllers/AvatarController.js'
import { createMockReply } from './helpers/mockReply.js'

describe('TranscriptionService', () => {
  const ambiente = { ...process.env }
  afterEach(() => {
    process.env = { ...ambiente }
  })

  it('rejeita áudio vazio, grande demais ou que não é áudio', async () => {
    await expect(TranscriptionService.transcrever(Buffer.alloc(0), 'audio/webm')).rejects.toThrow('Áudio vazio')
    await expect(
      TranscriptionService.transcrever(Buffer.alloc(11 * 1024 * 1024), 'audio/webm')
    ).rejects.toThrow('muito longo')
    await expect(TranscriptionService.transcrever(Buffer.from('x'), 'image/png')).rejects.toThrow('não suportado')
  })

  it('sem chave do Gemini/OpenAI explica o que configurar', async () => {
    delete process.env['GEMINI_API_KEY']
    delete process.env['OPENAI_API_KEY']
    await expect(TranscriptionService.transcrever(Buffer.from('x'), 'audio/webm')).rejects.toThrow(
      'configure um modelo Gemini ou OpenAI'
    )
  })

  it('usa a chave do .env quando não há configuração no banco', async () => {
    process.env['OPENAI_API_KEY'] = 'sk-teste'
    delete process.env['GEMINI_API_KEY']
    expect(await TranscriptionService.escolherProvedor()).toEqual({ tipo: 'openai', apiKey: 'sk-teste' })
  })
})

describe('Foto de perfil', () => {
  it('aceita só JPG, PNG e WebP', async () => {
    await expect(AvatarService.atualizar('u1', Buffer.from('x'), 'image/gif')).rejects.toThrow('JPG, PNG ou WebP')
  })

  it('o nome do arquivo público precisa ser <uuid>.<ext>', () => {
    expect(ARQUIVO_AVATAR.test('3f1c2a9e-8b7d-4c6e-9a10-1234567890ab.jpg')).toBe(true)
    expect(ARQUIVO_AVATAR.test('../../pdfs/segredo.pdf')).toBe(false)
    expect(ARQUIVO_AVATAR.test('foto.exe')).toBe(false)
  })

  it('a rota pública não lê caminhos fora de avatars/ (404)', async () => {
    const { reply, result } = createMockReply() as any
    await AvatarController.servir({ params: { userId: '..', arquivo: '..%2Fpdfs%2Fx.pdf' } } as any, reply)
    expect(result.statusCode).toBe(404)
  })
})
