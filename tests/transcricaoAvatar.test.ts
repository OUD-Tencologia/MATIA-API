import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', () => ({
  MinioService: {
    lerObjeto: vi.fn(async () => {
      throw new Error('não existe')
    }),
  },
}))
vi.mock('../src/models/LlmConfig.js', () => ({ default: { findAll: vi.fn(async () => []) } }))

import LlmConfig from '../src/models/LlmConfig.js'
import { TranscriptionService, classificarFalha, semChaves } from '../src/services/TranscriptionService.js'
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

  it('usa primeiro o modelo padrão quando ele é OpenAI/Gemini; Claude não entra', async () => {
    delete process.env['GEMINI_API_KEY']
    delete process.env['OPENAI_API_KEY']
    const linha = (provider: string, api_key: string) => ({ get: (k: string) => ({ provider, api_key } as any)[k] })
    const findAll = vi.mocked(LlmConfig.findAll)
    findAll.mockResolvedValueOnce([linha('openai', 'sk-o'), linha('gemini', 'AIza-g')] as any)
    expect(await TranscriptionService.provedores()).toEqual([
      { tipo: 'openai', apiKey: 'sk-o' },
      { tipo: 'gemini', apiKey: 'AIza-g' },
    ])
    expect(findAll).toHaveBeenLastCalledWith({
      where: { provider: ['gemini', 'openai'], ativo: true },
      order: [['padrao', 'DESC'], ['created_at', 'ASC']],
    })
  })

  it('classifica as falhas do provedor: chave, cota/créditos ou fora do ar', () => {
    expect(classificarFalha({ status: 400, message: '{"error":{"message":"API key not valid. Please pass a valid API key.","reason":"API_KEY_INVALID"}}' })).toBe('key')
    expect(classificarFalha({ status: 401, message: 'Incorrect API key provided' })).toBe('key')
    expect(classificarFalha({ status: 429, message: 'Quota exceeded for metric ... limit: 10' })).toBe('quota')
    expect(classificarFalha({ status: 429, code: 'insufficient_quota', message: 'You exceeded your current quota' })).toBe('quota')
    expect(classificarFalha({ message: 'RESOURCE_EXHAUSTED' })).toBe('quota')
    expect(classificarFalha({ status: 503, message: 'Service Unavailable' })).toBe('unavailable')
  })

  it('mascara chaves de API nas mensagens dos provedores antes de logar', () => {
    expect(semChaves('Incorrect API key provided: sk-proj-abc123********xyz9. You can find')).toBe('Incorrect API key provided: [chave oculta]. You can find')
    expect(semChaves('key=AIzaSyD-1234567890abcdef invalid')).toBe('key=[chave oculta] invalid')
    expect(semChaves('API key not valid.')).toBe('API key not valid.')
  })

  describe('com mais de um provedor', () => {
    const audio = Buffer.from('audio')
    const usarDois = () => {
      process.env['GEMINI_API_KEY'] = 'g-key'
      process.env['OPENAI_API_KEY'] = 'sk-key'
    }
    afterEach(() => vi.restoreAllMocks())

    it('Gemini falha (chave) → transcreve pela OpenAI', async () => {
      usarDois()
      vi.spyOn(TranscriptionService as any, 'comGemini').mockRejectedValue({ status: 400, message: 'API key not valid' })
      const openai = vi.spyOn(TranscriptionService as any, 'comOpenAI').mockResolvedValue('  Qual o prazo do recurso? ')
      expect(await TranscriptionService.transcrever(audio, 'audio/webm')).toBe('Qual o prazo do recurso?')
      expect(openai).toHaveBeenCalledWith(audio, 'audio/webm', 'sk-key')
    })

    it('todos falham → 503 explicando o motivo (cota tem prioridade)', async () => {
      usarDois()
      vi.spyOn(TranscriptionService as any, 'comGemini').mockRejectedValue({ status: 429, message: 'Quota exceeded, limit: 10' })
      vi.spyOn(TranscriptionService as any, 'comOpenAI').mockRejectedValue({ status: 401, message: 'Incorrect API key' })
      const erro: any = await TranscriptionService.transcrever(audio, 'audio/webm').catch((e) => e)
      expect(erro.statusCode).toBe(503)
      expect(erro.code).toBe('TRANSCRIPTION_UNAVAILABLE')
      expect(erro.message).toContain('limite de uso')
      expect(erro.message).toContain('Gemini')
      expect(erro.message).not.toContain('sk-key')
    })

    it('só chave inválida → pede para revisar em Config. LLMs', async () => {
      process.env['GEMINI_API_KEY'] = 'g-key'
      delete process.env['OPENAI_API_KEY']
      vi.spyOn(TranscriptionService as any, 'comGemini').mockRejectedValue({ status: 400, message: 'API_KEY_INVALID' })
      await expect(TranscriptionService.transcrever(audio, 'audio/webm')).rejects.toThrow('Config. LLMs')
    })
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
