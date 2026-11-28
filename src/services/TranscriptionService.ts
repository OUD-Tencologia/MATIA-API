import { GoogleGenAI } from '@google/genai'
import OpenAI, { toFile } from 'openai'
import LlmConfig from '../models/LlmConfig.js'
import { InternalServerError, ValidationError } from '../errors/errors.js'

/** Tamanho máximo do áudio (1 a 2 minutos de fala em webm/opus ficam bem abaixo disso). */
export const TAMANHO_MAX_AUDIO = 10 * 1024 * 1024

const GEMINI_MODEL = process.env['TRANSCRIBE_GEMINI_MODEL'] || 'gemini-2.5-flash'
const OPENAI_MODEL = process.env['TRANSCRIBE_OPENAI_MODEL'] || 'whisper-1'

type Provedor = { tipo: 'gemini' | 'openai'; apiKey: string }

/**
 * Transcrição de voz para texto (pergunta por voz no chat).
 *
 * Escolhe o provedor nesta ordem: configuração de LLM ativa do Gemini, depois da OpenAI
 * (Config. LLMs), e por fim as variáveis GEMINI_API_KEY / OPENAI_API_KEY do .env.
 * Só transcreve; a pergunta segue o fluxo normal do chat depois que o usuário a envia.
 */
export class TranscriptionService {

    static async escolherProvedor(): Promise<Provedor | null> {
        for (const tipo of ['gemini', 'openai'] as const) {
            const config = await LlmConfig.findOne({ where: { provider: tipo, ativo: true } })
            const apiKey = config?.get('api_key') as string | undefined
            if (apiKey) return { tipo, apiKey }
        }
        if (process.env['GEMINI_API_KEY']) return { tipo: 'gemini', apiKey: process.env['GEMINI_API_KEY'] }
        if (process.env['OPENAI_API_KEY']) return { tipo: 'openai', apiKey: process.env['OPENAI_API_KEY'] }
        return null
    }

    static async transcrever(audio: Buffer, mimeType: string): Promise<string> {
        if (!audio?.length) throw new ValidationError('Áudio vazio.')
        if (audio.length > TAMANHO_MAX_AUDIO) throw new ValidationError('Áudio muito longo (máx. 10 MB).')
        if (!mimeType?.startsWith('audio/')) throw new ValidationError('Formato de áudio não suportado.')

        const provedor = await this.escolherProvedor()
        if (!provedor) {
            throw new InternalServerError(
                'Transcrição de voz indisponível: configure um modelo Gemini ou OpenAI em Config. LLMs.'
            )
        }

        try {
            const texto =
                provedor.tipo === 'gemini'
                    ? await this.comGemini(audio, mimeType, provedor.apiKey)
                    : await this.comOpenAI(audio, mimeType, provedor.apiKey)
            return texto.trim()
        } catch (error: any) {
            console.error(`[TranscriptionService] Falha (${provedor.tipo}):`, error?.message || error)
            throw new InternalServerError('Não foi possível transcrever o áudio.')
        }
    }

    private static async comGemini(audio: Buffer, mimeType: string, apiKey: string): Promise<string> {
        const ai = new GoogleGenAI({ apiKey })
        const response = await ai.models.generateContent({
            model: GEMINI_MODEL,
            contents: [{
                role: 'user',
                parts: [
                    {
                        text: 'Transcreva fielmente este áudio em português do Brasil. É uma pergunta jurídica. ' +
                            'Responda apenas com o texto falado, sem comentários. Se não houver fala, responda vazio.',
                    },
                    { inlineData: { data: audio.toString('base64'), mimeType } },
                ],
            }],
        })
        return response.text ?? ''
    }

    private static async comOpenAI(audio: Buffer, mimeType: string, apiKey: string): Promise<string> {
        const client = new OpenAI({ apiKey })
        const extensao = mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'mp4' : 'webm'
        const file = await toFile(audio, `pergunta.${extensao}`, { type: mimeType })
        const result = await client.audio.transcriptions.create({ file, model: OPENAI_MODEL, language: 'pt' })
        return result.text ?? ''
    }
}
