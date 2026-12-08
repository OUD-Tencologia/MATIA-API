import type { FastifyInstance } from 'fastify'
import { TranscriptionController } from '../controllers/TranscriptionController.js'

/**
 * POST /api/chat/transcribe — pergunta por voz. Ficou no mesmo endereço quando o chat antigo (/chat/*) foi
 * removido (spec 004, research R2), porque o frontend usa este caminho.
 */
export default async function transcriptionRoutes(fastify: FastifyInstance) {
    fastify.post(
        '/chat/transcribe',
        {
            schema: {
                tags: ['Chat'],
                summary: 'Transcreve uma pergunta falada',
                description:
                    'Recebe um áudio (multipart/form-data, campo `file`, até 10 MB) e devolve o texto. ' +
                    'Não salva nada: o texto volta para o campo do chat e segue o fluxo normal ao ser enviado.',
                consumes: ['multipart/form-data'],
                security: [{ bearerAuth: [] }],
            },
            preHandler: [fastify.authenticate],
            config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
        },
        TranscriptionController.transcrever
    )
}
