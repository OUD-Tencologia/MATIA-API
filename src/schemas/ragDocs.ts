/**
 * Texto do Swagger compartilhado pelas rotas que chamam o RAG (spec 003, contracts/api.md A.6).
 * Fica só na descrição: declarar respostas de erro no schema faria o Fastify filtrar o envelope.
 */
export const ERROS_DAS_ROTAS_RAG = `

**Erros** (envelope \`{ success: false, error: { code, message, statusCode, details } }\`; quando houve operação,
\`details.operation = { id, status, conversation_id }\`):

| HTTP | code | Reenviar? |
|---|---|---|
| 400 | \`IDEMPOTENCY_KEY_REQUIRED\` (ausente ou fora do formato) / validação | Não: corrigir o pedido |
| 401 | sessão expirada | Renovar a sessão e repetir com a **mesma** chave |
| 403 | \`COMPANY_SUSPENDED\` / sem permissão | Não |
| 404 | conversa ou documento inexistente ou de outro usuário | Não |
| 409 | \`IDEMPOTENCY_KEY_CONFLICT\` (mesma chave, pedido diferente) | Não: nova pergunta usa chave nova |
| 409 | \`OPERATION_IN_PROGRESS\` | Aguardar e verificar com a mesma chave |
| 413 | \`FILE_TOO_LARGE\` (\`details.max_bytes\`) / \`RAG_BUDGET_EXCEEDED\` | Não |
| 415 | \`UNSUPPORTED_MEDIA_TYPE\` | Não |
| 422 | \`RAG_REQUEST_REJECTED\` (regra de negócio do motor de IA) | Não |
| 429 | \`RAG_RATE_LIMITED\` (\`Retry-After\`, \`details.retry_after_seconds\`) | Depois do prazo, mesma chave |
| 429 | \`ERR_7000\` (limite de pedidos do MATIA; \`Retry-After\`, \`details.retry_after_seconds\`) | Depois do prazo, mesma chave |
| 502/503 | \`RAG_UNAVAILABLE\` / \`AI_CONFIG_MISSING\` | Mesma chave, quando o serviço voltar |
| 504 | \`OPERATION_UNCERTAIN\` (resultado desconhecido) | "Verificar" com a mesma chave; nunca chave nova |

Replay (mesma chave e mesmo pedido de operação concluída) devolve o resultado gravado com
\`operation.replayed = true\`, sem nova chamada ao RAG e sem somar consulta ou custo.`
