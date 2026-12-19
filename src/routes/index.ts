import type { FastifyInstance } from 'fastify'
import healthRoutes from './healthRoutes.js'
import loginRoutes from './loginRoutes.js'
import companyRoutes from './companyRoutes.js'
import profileRoutes from './profileRoutes.js'
import transcriptionRoutes from './transcriptionRoutes.js'
import dashboardRoutes from './dashboardRoutes.js'
import chatMatiaRoutes from './chatMatiaRoutes.js'
import llmConfigRoutes from './llmConfigRoutes.js'
import conversationsRoutes from './conversationRoutes.js'
import documentsRoutes from './documentsRoutes.js'
import generatedDocumentRoutes from './generatedDocumentRoutes.js'
import documentTemplateRoutes from './documentTemplateRoutes.js'
import signatureRoutes from './signatureRoutes.js'
import textSnippetRoutes from './textSnippetRoutes.js'
import audioEvidenceRoutes from './audioEvidenceRoutes.js'

/**
 * Lista única das rotas da API (spec 004). O server.ts e os testes de rotas removidas usam esta função,
 * para que o teste prove exatamente o que vai para produção.
 */
export async function registerApiRoutes(fastify: FastifyInstance): Promise<void> {
  await fastify.register(healthRoutes, { prefix: '/api' })
  await fastify.register(loginRoutes, { prefix: '/api/auth' })
  await fastify.register(companyRoutes, { prefix: '/api/companies' })
  await fastify.register(profileRoutes, { prefix: '/api/profile' })
  await fastify.register(transcriptionRoutes, { prefix: '/api' })
  await fastify.register(dashboardRoutes, { prefix: '/api' })
  await fastify.register(chatMatiaRoutes, { prefix: '/api' })
  await fastify.register(llmConfigRoutes, { prefix: '/api/llm-config' })
  await fastify.register(conversationsRoutes, { prefix: '/api/conversations' })
  await fastify.register(documentsRoutes, { prefix: '/api/documents' })
  await fastify.register(generatedDocumentRoutes, { prefix: '/api/generated-documents' })
  await fastify.register(documentTemplateRoutes, { prefix: '/api/document-templates' })
  await fastify.register(signatureRoutes, { prefix: '/api/signature' })
  await fastify.register(textSnippetRoutes, { prefix: '/api/text-snippets' })
  await fastify.register(audioEvidenceRoutes, { prefix: '/api/audio-evidence' })
}
