import type { FastifySchema } from 'fastify'

const documentResponse = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    filename: { type: 'string' },
    legal_doc_type: { type: ['string', 'null'] },
    template_id: { type: ['string', 'null'] },
    template_name_snapshot: { type: 'string' },
    included_signature: { type: 'boolean' },
    conversation_id: { type: 'string' },
    source_message_id: { type: ['string', 'null'] },
    file_size: { type: 'integer' },
    created_at: { type: 'string' },
  },
} as const

const urlResponse = {
  type: 'object',
  properties: { url: { type: 'string' }, expires_at: { type: 'string' } },
} as const

/** GET /api/generated-documents/suggestion */
export const suggestionSchema: FastifySchema = {
  tags: ['Documentos gerados'],
  summary: 'Dados para a janela "Gerar Word" (respostas candidatas, título sugerido, templates)',
  querystring: {
    type: 'object',
    required: ['conversation_id'],
    properties: {
      conversation_id: { type: 'string', format: 'uuid' },
      message_id: { type: 'string', format: 'uuid' },
    },
    additionalProperties: false,
  },
}

/** POST /api/generated-documents */
export const generateSchema: FastifySchema = {
  tags: ['Documentos gerados'],
  summary: 'Gera o DOCX de uma resposta da IA no template do usuário',
  body: {
    type: 'object',
    required: ['conversation_id'],
    properties: {
      conversation_id: { type: 'string', format: 'uuid' },
      message_id: { type: 'string', format: 'uuid' },
      title: { type: 'string', maxLength: 300 },
      template_id: { type: ['string', 'null'], format: 'uuid' },
      include_signature: { type: 'boolean' },
    },
    additionalProperties: false,
  },
  response: {
    201: {
      type: 'object',
      properties: {
        success: { type: 'boolean' },
        data: { type: 'object', properties: { document: documentResponse, download_url: { type: 'string' } } },
      },
    },
  },
}

/** GET /api/generated-documents/:id/download-url */
export const downloadUrlSchema: FastifySchema = {
  tags: ['Documentos gerados'],
  summary: 'URL temporária (15 min) para baixar o documento',
  params: {
    type: 'object',
    required: ['id'],
    properties: { id: { type: 'string', format: 'uuid' } },
    additionalProperties: false,
  },
  response: { 200: { type: 'object', properties: { success: { type: 'boolean' }, data: urlResponse } } },
}
