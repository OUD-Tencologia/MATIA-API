/** Esquemas de /api/text-snippets (contracts/api.md §3). A validação fina fica no TextSnippetService. */
const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
  additionalProperties: false,
} as const

const listQuery = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['snippet', 'shortcut'] },
    category: { type: 'string', maxLength: 60 },
    q: { type: 'string', maxLength: 200 },
    scope: { type: 'string', enum: ['all', 'mine', 'platform'] },
  },
  additionalProperties: false,
} as const

const body = {
  type: 'object',
  properties: {
    kind: { type: 'string' },
    category: { type: 'string' },
    title: { type: 'string' },
    content: { type: 'string' },
    legal_doc_type: { type: ['string', 'null'] },
    scope: { type: 'string', enum: ['mine', 'platform'] },
  },
  additionalProperties: false,
} as const

export const textSnippetSchemas = { idParams, listQuery, body }
