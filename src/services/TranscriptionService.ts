import { GoogleGenAI } from '@google/genai'
import OpenAI, { toFile } from 'openai'
import LlmConfig from '../models/LlmConfig.js'
import { TranscriptionUnavailableError, ValidationError } from '../errors/errors.js'
import { Logger } from '../utils/logger.js'

const log = new Logger()

/** Tamanho máximo do áudio (1 a 2 minutos de fala em webm/opus ficam bem abaixo disso). */
export const TAMANHO_MAX_AUDIO = 10 * 1024 * 1024

const GEMINI_MODEL = process.env['TRANSCRIBE_GEMINI_MODEL'] || 'gemini-2.5-flash'
const OPENAI_MODEL = process.env['TRANSCRIBE_OPENAI_MODEL'] || 'whisper-1'

/** Provedor de transcrição com a chave (reaproveitado pela spec 007; a chave nunca sai do servidor). */
export type Provedor = { tipo: 'gemini' | 'openai'; apiKey: string }
export type Falha = 'key' | 'quota' | 'unavailable'

export const NOMES_PROVEDORES: Record<Provedor['tipo'], string> = { gemini: 'Gemini', openai: 'OpenAI' }

/**
 * Tipo de falha do provedor, pela resposta de erro do SDK:
 * - key: chave inválida/sem permissão (Gemini API_KEY_INVALID/400, OpenAI 401)
 * - quota: cota ou créditos esgotados (429, RESOURCE_EXHAUSTED, insufficient_quota)
 */
export function classificarFalha(error: any): Falha {
  const status = Number(error?.status ?? error?.code ?? error?.error?.code)
  const texto = `${error?.message ?? ''} ${JSON.stringify(error?.error ?? '')} ${error?.code ?? ''}`.toLowerCase()
  if (status === 429 || /resource_exhausted|insufficient_quota|quota|credit|billing|rate limit/.test(texto)) return 'quota'
  if (status === 401 || status === 403 || /api_key_invalid|api key not valid|invalid_api_key|incorrect api key|permission_denied/.test(texto)) {
    return 'key'
  }
  return 'unavailable'
}

/** Mascara chaves de API que os provedores repetem nas mensagens de erro (OpenAI "sk-…", Google "AIza…"). */
export function semChaves(texto: string): string {
  return texto.replace(/\b(sk-[A-Za-z0-9_*-]{6,}|AIza[A-Za-z0-9_-]{10,})/g, '[chave oculta]')
}

/** Mensagem para o usuário conforme a falha mais relevante (cota > chave > fora do ar). */
export function mensagemDaFalha(falha: Falha, provedores: string): string {
  if (falha === 'quota') {
    return `O limite de uso do serviço de transcrição (${provedores}) acabou. Digite a pergunta ou tente mais tarde; o administrador pode ampliar o plano do provedor.`
  }
  if (falha === 'key') {
    return `A chave de API do serviço de transcrição (${provedores}) é inválida. Peça ao administrador para revisá-la em Config. LLMs.`
  }
  return 'O serviço de transcrição está fora do ar no momento. Digite a pergunta ou tente de novo em instantes.'
}

/**
 * Transcrição de voz para texto (pergunta por voz no chat).
 *
 * Escolhe o provedor nesta ordem: configuração de LLM ativa do Gemini, depois da OpenAI
 * (Config. LLMs), e por fim as variáveis GEMINI_API_KEY / OPENAI_API_KEY do .env.
 * Só transcreve; a pergunta segue o fluxo normal do chat depois que o usuário a envia.
 */
export class TranscriptionService {

    /** Provedores disponíveis, na ordem de tentativa (sem repetir a mesma chave). */
    static async provedores(): Promise<Provedor[]> {
        const lista: Provedor[] = []
        const add = (tipo: Provedor['tipo'], apiKey: string | undefined) => {
            if (apiKey && !lista.some((p) => p.apiKey === apiKey)) lista.push({ tipo, apiKey })
        }
        // Mesma regra que a tela Config. LLMs mostra: primeiro o modelo padrão (se for Gemini/OpenAI,
        // uma chave serve para respostas e voz); depois os outros Gemini/OpenAI ativos, na ordem da lista.
        const configs = await LlmConfig.findAll({
            where: { provider: ['gemini', 'openai'], ativo: true },
            order: [['padrao', 'DESC'], ['created_at', 'ASC']],
        })
        for (const c of configs) add(c.get('provider') as Provedor['tipo'], c.get('api_key') as string | undefined)
        add('gemini', process.env['GEMINI_API_KEY'])
        add('openai', process.env['OPENAI_API_KEY'])
        return lista
    }

    static async escolherProvedor(): Promise<Provedor | null> {
        return (await this.provedores())[0] ?? null
    }

    static async transcrever(audio: Buffer, mimeType: string): Promise<string> {
        if (!audio?.length) throw new ValidationError('Áudio vazio.')
        if (audio.length > TAMANHO_MAX_AUDIO) throw new ValidationError('Áudio muito longo (máx. 10 MB).')
        if (!mimeType?.startsWith('audio/')) throw new ValidationError('Formato de áudio não suportado.')

        const provedores = await this.provedores()
        if (!provedores.length) {
            throw new TranscriptionUnavailableError(
                'not_configured',
                'Transcrição de voz indisponível: configure um modelo Gemini ou OpenAI em Config. LLMs.'
            )
        }

        // Tenta cada provedor; se um falhar (chave, cota, fora do ar), passa para o próximo
        const falhas: Array<{ tipo: Provedor['tipo']; falha: Falha }> = []
        for (const provedor of provedores) {
            try {
                const texto =
                    provedor.tipo === 'gemini'
                        ? await this.comGemini(audio, mimeType, provedor.apiKey)
                        : await this.comOpenAI(audio, mimeType, provedor.apiKey)
                return texto.trim()
            } catch (error: any) {
                const falha = classificarFalha(error)
                falhas.push({ tipo: provedor.tipo, falha })
                // Só o tipo e a mensagem do provedor: nunca a chave nem o áudio
                log.warn('[TranscriptionService] Provedor falhou', { provider: provedor.tipo, reason: falha, detail: semChaves(String(error?.message ?? error)).slice(0, 300) })
            }
        }

        const principal: Falha = falhas.some((f) => f.falha === 'quota') ? 'quota' : falhas.some((f) => f.falha === 'key') ? 'key' : 'unavailable'
        const nomes = [...new Set(falhas.filter((f) => f.falha === principal).map((f) => NOMES_PROVEDORES[f.tipo]))].join(' e ')
        throw new TranscriptionUnavailableError(principal, mensagemDaFalha(principal, nomes))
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
