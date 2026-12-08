import type { FastifySchema } from 'fastify'

// POST /documents/upload (multipart/form-data)
// O arquivo vem no body multipart, os campos opcionais via querystring
// ─────────────────────────────────────────────
export const uploadDocumentSchema: FastifySchema = {
  querystring: {
    type: 'object',
    required: [],
    properties: {
      conversation_id: {
        type: 'string',
        format: 'uuid',
        description: 'UUID da conversa existente (opcional — se não informado, uma nova conversa é criada)',
      },
    } as const,
    additionalProperties: false,
  },
}

// ─────────────────────────────────────────────
// NOVO: Pergunta sobre documento(s) de uma conversa
// POST /documents/ask
// ─────────────────────────────────────────────
export const askDocumentSchema: FastifySchema = {
  body: {
    type: 'object',
    required: ['question', 'conversation_id'],
    properties: {
      question: {
        type: 'string',
        description: 'Pergunta sobre o(s) documento(s) da conversa',
      },
      conversation_id: {
        type: 'string',
        format: 'uuid',
        description: 'UUID da conversa que contém os documentos',
      },
      response_style: {
        type: 'string',
        enum: ['objetiva', 'equilibrada', 'detalhada', 'didatica'],
        default: 'equilibrada',
      },
    } as const,
    additionalProperties: false,
  },
}