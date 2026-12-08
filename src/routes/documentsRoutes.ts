import type { FastifyInstance } from 'fastify'
import * as documentsController from '../controllers/documentsController.js'

import { uploadDocumentSchema, askDocumentSchema } from '../schemas/documentsSchema.js'

const documentsRoutes = async (fastify: FastifyInstance) => {

    // Spec 003 (FR-030): o CRUD genérico (POST /, GET /, GET|PUT|DELETE /:id) foi removido —
    // listava e alterava documentos de qualquer usuário. Documentos entram pelo upload e são
    // lidos pelo histórico da própria conversa.

    // ─────────────────────────────────────────────
    // Upload de documento para o RAG
    // POST /documents/upload
    // ─────────────────────────────────────────────
    fastify.post(
        '/upload',
        {
            schema: {
                tags: ['Documents'],
                summary: 'Faz upload de um documento para análise pela IA',
                description: 'Recebe PDF, TXT, PNG ou JPEG via multipart/form-data, envia ao RAG para indexação e vincula à conversa.',
                security: [{ bearerAuth: [] }],
                querystring: uploadDocumentSchema.querystring,
                consumes: ['multipart/form-data'],
            },
            preHandler: [fastify.authenticate],
        },
        documentsController.uploadDocument as any
    )

    // ─────────────────────────────────────────────
    // Pergunta sobre documentos de uma conversa
    // POST /documents/ask
    // ─────────────────────────────────────────────
    fastify.post(
        '/ask',
        {
            schema: {
                tags: ['Documents'],
                summary: 'Faz uma pergunta sobre os documentos de uma conversa',
                description: 'Busca todos os documentos vinculados à conversa e consulta o RAG para responder.',
                security: [{ bearerAuth: [] }],
                headers: askDocumentSchema.headers,
                body: askDocumentSchema.body,
            },
            preHandler: [fastify.authenticate],
        },
        documentsController.askDocument as any
    )
}

export default documentsRoutes