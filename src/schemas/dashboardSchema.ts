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
    'SUPER-ADMIN vê todas ou filtra por company_id. Nunca traz pergunta, resposta nem nome de arquivo.\n\n' +
    '`series` traz todos os intervalos do período, inclusive os vazios (zeros), em ordem. `recent[].cost_brl` é ' +
    '`null` quando o custo ainda é pendente. `scope.reason = "NO_COMPANY"` (ADMIN sem empresa) vem com tudo zerado.\n\n' +
    '**Exemplo (200)**:\n\n```json\n' +
    JSON.stringify(
      {
        success: true,
        data: {
          period: {
            key: '30d',
            from: '2026-11-09T03:00:00.000Z',
            to: '2026-12-09T03:00:00.000Z',
            bucket: 'day',
          },
          scope: {
            company_id: '4150c0e3-0000-4000-8000-000000000000',
            all_companies: false,
            reason: null,
          },
          summary: {
            queries: 6,
            tokens: 48211,
            cost_brl: 1.2149,
            pending_cost_queries: 0,
            active_users: 1,
          },
          previous: {
            queries: 0,
            tokens: 0,
            cost_brl: 0,
            pending_cost_queries: 0,
            active_users: 0,
          },
          series: [
            {
              start: '2026-12-08T04:00:00.000Z',
              queries: 6,
              tokens: 48211,
              cost_brl: 1.2149,
              pending_cost_queries: 0,
            },
          ],
          recent: [
            {
              operation_id: '1913e9e9-0000-4000-8000-000000000000',
              user: {
                id: 'e825c0ab-0000-4000-8000-000000000000',
                nome: 'Usuária A',
              },
              kind: 'ask',
              tokens: 9120,
              cost_brl: 0.5373,
              created_at: '2026-12-08T18:10:02.000Z',
            },
          ],
        },
      },
      null,
      2
    ) +
    '\n```\n\n**Erros**: 400 (`period` ou `company_id` inválido), 401 (sem sessão), 403 (papel USER), ' +
    '429 (`ERR_7000`, com `Retry-After`).',
  security: [{ bearerAuth: [] }],
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      period: {
        type: 'string',
        enum: ['7d', '30d', '90d', '1y'],
        default: '30d',
      },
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
                    properties: {
                      id: { type: 'string' },
                      nome: { type: ['string', 'null'] },
                    },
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
