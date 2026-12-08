import type { FastifyInstance } from 'fastify'
import * as documentsController from '../controllers/documentsController.js'

import { ERROS_DAS_ROTAS_RAG } from '../schemas/ragDocs.js'
import { uploadDocumentSchema, askDocumentSchema, idempotencyKeyHeaders } from '../schemas/documentsSchema.js'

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
                description: 'Recebe PDF, TXT, PNG ou JPEG (até 15.000.000 bytes, tipo conferido pelo conteúdo) via multipart/form-data, envia ao RAG para indexação e vincula à conversa. Exige Idempotency-Key; reenvio com a mesma chave devolve o mesmo documento.' + ERROS_DAS_ROTAS_RAG,
                security: [{ bearerAuth: [] }],
                headers: idempotencyKeyHeaders,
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
                description: 'Consulta o RAG sobre os documentos da conversa (só do dono). Exige Idempotency-Key; a resposta traz fontes com o ID local do documento e páginas.' + ERROS_DAS_ROTAS_RAG,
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