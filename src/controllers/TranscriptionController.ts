import type { FastifyReply, FastifyRequest } from 'fastify'
import '@fastify/multipart'
import { TranscriptionService, TAMANHO_MAX_AUDIO } from '../services/TranscriptionService.js'
import { ValidationError } from '../errors/errors.js'
import { successResponse } from '../utils/response.js'

export class TranscriptionController {

    /** POST /api/chat/transcribe — multipart com o campo `file` (áudio). Devolve { text }. */
    static async transcrever(request: FastifyRequest, _reply: FastifyReply) {
        // Pedido sem multipart: request.file() lançaria um erro genérico (500); é erro do cliente
        if (!request.isMultipart()) throw new ValidationError('Envie o áudio em multipart/form-data, no campo file.')
        const data = await request.file({ limits: { fileSize: TAMANHO_MAX_AUDIO } })
        if (!data) throw new ValidationError('Áudio não enviado.')

        const audio = await data.toBuffer()
        // O navegador manda "audio/webm;codecs=opus": o provedor só precisa do tipo base
        const mimeType = (data.mimetype || '').split(';')[0]
        const text = await TranscriptionService.transcrever(audio, mimeType)
        return successResponse({ text }, text ? 'Áudio transcrito com sucesso' : 'Nenhuma fala reconhecida')
    }
}
