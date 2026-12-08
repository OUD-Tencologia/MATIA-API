/** Spec 004 — GET /api/dashboard (contracts/api.md A.1). */
const totais = {
  type: 'object',
  properties: {
    queries: { type: 'integer' },
    tokens: { type: 'integer' },
    cost_brl: { type: 'number' },
    pending_cost_queries: { type: 'integer' },
    active_users: { type: 'integer' },
  },
}

export const dashboardSchema = {
  tags: ['Dashboard'],
  summary: 'Painel de uso (consultas, tokens e custo)',
  description:
    'Operações concluídas no RAG, no período pedido. ADMIN vê só a própria empresa (company_id da query é ignorado); ' +
    'SUPER-ADMIN vê todas ou filtra por company_id. Nunca traz pergunta, resposta nem nome de arquivo.',
  security: [{ bearerAuth: [] }],
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      period: { type: 'string', enum: ['7d', '30d', '90d', '1y'], default: '30d' },
      company_id: { type: 'string', format: 'uuid' },
    },
  },
  response: {
    200: {
      type: 'object',
      properties: {
        success: { type: 'boolean' },
        data: {
          type: 'object',
          properties: {
            period: {
              type: 'object',
              properties: {
                key: { type: 'string' },
                from: { type: 'string' },
                to: { type: 'string' },
                bucket: { type: 'string' },
              },
            },
            scope: {
              type: 'object',
              properties: {
                company_id: { type: ['string', 'null'] },
                all_companies: { type: 'boolean' },
                reason: { type: ['string', 'null'] },
              },
            },
            summary: totais,
            previous: totais,
            series: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  start: { type: 'string' },
                  queries: { type: 'integer' },
                  tokens: { type: 'integer' },
                  cost_brl: { type: 'number' },
                  pending_cost_queries: { type: 'integer' },
                },
              },
            },
            recent: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  operation_id: { type: 'string' },
                  user: {
                    type: 'object',
                    properties: { id: { type: 'string' }, nome: { type: ['string', 'null'] } },
                  },
                  kind: { type: 'string' },
                  tokens: { type: 'integer' },
                  cost_brl: { type: ['number', 'null'] },
                  created_at: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
  },
} as const
