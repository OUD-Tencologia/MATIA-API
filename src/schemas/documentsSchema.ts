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
/** Cabeçalho Idempotency-Key (spec 003). Opcional no schema: o controller valida e responde 400 IDEMPOTENCY_KEY_REQUIRED. */
export const idempotencyKeyHeaders = {
  type: 'object',
  properties: {
    'idempotency-key': {
      type: 'string',
      description: 'Obrigatório. Identifica a operação: 16–128 caracteres [A-Za-z0-9_-]. Reenvio usa a mesma chave.',
    },
  },
} as const

export const askDocumentSchema: FastifySchema = {
  headers: idempotencyKeyHeaders,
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