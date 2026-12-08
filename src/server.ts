import healthRoutes from './routes/healthRoutes.js'
import './init.js';
import cors from '@fastify/cors'
import type { FastifyRequest, FastifyReply } from 'fastify';
import swagger from '@fastify/swagger'
import fastifyEnv from '@fastify/env'
import cookie from '@fastify/cookie';
import { rateLimitPlugin } from './plugins/ratelimit.js'
import multipart from '@fastify/multipart'

import authenticate from './plugins/authPlugin.js'
import swaggerUi from '@fastify/swagger-ui'
import type { FastifyInstance } from 'fastify'
import Fastify from 'fastify'
import { config } from 'dotenv'

// Carrega variáveis de ambiente ANTES de importar db.js
config()
// Fuso usado nas datas por extenso (ex.: "Local, 3 de dezembro de 2026") e nos logs
process.env.TZ = process.env.APP_TIMEZONE || 'America/Cuiaba'

// Importação da instância do Sequelize e Models
import sequelize from './db.js'
import loginRoutes from './routes/loginRoutes.js'
import activityLogsRoutes from './routes/activity_logsRoutes.js'
import conversationDocumentsRoutes from './routes/conversation_documentsRoutes.js'
import conversationsRoutes from './routes/conversationRoutes.js'
import documentsAnalysesRoutes from './routes/documents_analysisRoutes.js'
import documentsTagsRelationsRoutes from './routes/documents_tags_relationsRoutes.js'
import documentsTagsRoutes from './routes/documents_tagsRoutes.js'
import documentsRoutes from './routes/documentsRoutes.js'
import messagesRoutes from './routes/messagesRoutes.js'
import chatRoutes from './routes/chatRoutes.js'
import chatMatiaRoutes from './routes/chatMatiaRoutes.js';
import companyRoutes from './routes/companyRoutes.js'
import profileRoutes from './routes/profileRoutes.js'
import userActivityLogsRoutes from './routes/user_activity_logRoutes.js'
import userRoleRoutes from './routes/user_roleRoutes.js'
import {
  errorHandler,
  setupGlobalErrorHandlers,
} from './middleware/errorHandler.js'
import { helmetPlugin } from './plugins/helmet.js'
import { cachePlugin } from './plugins/cachePlugin.js'
import { setupAssociations } from "./models/setupAssociations.js";
import llmConfigRoutes from "./routes/llmConfigRoutes.js";
import generatedDocumentRoutes from './routes/generatedDocumentRoutes.js'
import documentTemplateRoutes from './routes/documentTemplateRoutes.js'
import signatureRoutes from './routes/signatureRoutes.js'
import textSnippetRoutes from './routes/textSnippetRoutes.js'


const fastify: FastifyInstance = Fastify({
  logger: {
    level: process.env.LOG_LEVEL || 'info',
  },
  requestIdHeader: 'x-request-id',
  requestIdLogLabel: 'requestId',
  disableRequestLogging: false,
  genReqId: () => crypto.randomUUID(),
  // Spec 003: perguntas sobre documentos podem levar até 900 s na API RAG (+ margem)
  requestTimeout: 960_000,
})

declare module 'fastify' {
  export interface FastifyInstance {
    requireSuperAdmin: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

await fastify.register(fastifyEnv, {
  schema: {
    type: 'object',
    required: [
      'JWT_SECRET',
      'JWT_REFRESH_SECRET',
      'COOKIE_SECRET',
      'FRONTEND_URL',
      'DB_PORT',
      'DB_HOST',
      'DB_NAME',
      'DB_USER',
      'DB_PASS',
      'SMTP_HOST',
      'SMTP_PORT',
      'SMTP_SECURE',
      'SMTP_USER',
      'SMTP_PASS',
      'MAIL_FROM',
      'GEMINI_API_KEY',
    ],
    properties: {
      JWT_SECRET: { type: 'string' },
      JWT_REFRESH_SECRET: { type: 'string' },
      COOKIE_SECRET: { type: 'string' },
      FRONTEND_URL: { type: 'string' },
      DB_HOST: { type: 'string' },
      DB_PORT: { type: 'number' },
      DB_NAME: { type: 'string' },
      DB_USER: { type: 'string' },
      DB_PASS: { type: 'string' },
      // Nossas novas variáveis de E-mail
      SMTP_HOST: { type: 'string' },
      SMTP_PORT: { type: 'number' },
      SMTP_SECURE: { type: 'boolean' },
      SMTP_USER: { type: 'string' },
      SMTP_PASS: { type: 'string' },
      MAIL_FROM: { type: 'string' },
      GEMINI_API_KEY: { type: 'string' },
      // RAG (Api-Rag-Matia)
      MATIA_RAG_BASE_URL: { type: 'string', default: 'http://localhost:4001' },
      MATIA_RAG_API_KEY: { type: 'string' },
      MATIA_RAG_SEND_DOCUMENT_TYPE: { type: 'boolean', default: false },
      // Spec 003: tempos alinhados aos da API RAG (120 s normal, 900 s documental) + margem
      MATIA_RAG_TIMEOUT_MS: { type: 'number', default: 130000 },
      MATIA_RAG_DOCUMENT_TIMEOUT_MS: { type: 'number', default: 910000 },
      // Limite de upload de documentos para o RAG (15 MB decimais)
      MATIA_DOCUMENT_MAX_BYTES: { type: 'number', default: 15000000 },
      APP_TIMEZONE: { type: 'string', default: 'America/Cuiaba' },
      // MinIO: endereço interno (backend → MinIO) e público (URLs assinadas abertas pelo navegador)
      MINIO_ENDPOINT: { type: 'string', default: 'minio' },
      MINIO_PORT: { type: 'number', default: 9000 },
      MINIO_PUBLIC_HOST: { type: 'string' },
      MINIO_PUBLIC_PORT: { type: 'number' },
      MINIO_PUBLIC_USE_SSL: { type: 'boolean' },
    },
  },
  dotenv: true,
})
await fastify.register(cookie, {
  secret: process.env.COOKIE_SECRET,
  hook: 'onRequest'
})

await fastify.register(helmetPlugin)
await fastify.register(cachePlugin)
await fastify.register(rateLimitPlugin)
await fastify.register(multipart, {
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB
  }
})

fastify.setErrorHandler(errorHandler)
setupGlobalErrorHandlers(fastify.log)

await fastify.register(authenticate)
fastify.decorate('requireSuperAdmin', async function (request, reply) {
  const user = request.user as any;

  if (user.role !== 'SUPER-ADMIN') {
    return reply.status(403).send({
      success: false,
      message: 'Acesso negado. Apenas o Super Administrador pode gerenciar as configurações de Inteligência Artificial.'
    });
  }
});

// --- CONFIGURAÇÃO DE CORS (AJUSTADA PARA VPS) ---
await fastify.register(cors, {
  origin: [
    'http://localhost:4200',
    'http://localhost:3000',
    'http://localhost:5173',
    'http://192.168.17.16',
    'https://matia-legal-ai.vercel.app',
    'https://www.matia.com.br',
    // Endereço público do front (ex.: https://192.168.17.16), definido no .env
    ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL.replace(/\/$/, '')] : []),
  ],

  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  // Spec 003: Idempotency-Key identifica cada pergunta/upload; Retry-After indica quando tentar de novo
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Idempotency-Key'],
  exposedHeaders: ['Retry-After'],
  credentials: true,
  maxAge: 86400,
})

// --- SWAGGER/OPENAPI ---
const isProduction = process.env.NODE_ENV === 'production';

await fastify.register(swagger, {
  openapi: {
    info: {
      title: 'Matia Legal AI API',
      description: 'API completa para chatbot jurídico com IA',
      version: '1.0.0',
    },
    servers: [
      {
        url: isProduction ? `${(process.env.FRONTEND_URL || 'http://192.168.17.16').replace(/\/$/, '')}/api` : 'http://localhost:3002',
        description: isProduction ? 'Servidor de Produção (VPS)' : 'Ambiente Local',
      }
    ],

    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
    },
    // Opcional: Aplica segurança globalmente na doc
    security: [{ bearerAuth: [] }],
  }, // Fecha openapi
}); // Fecha o register

// --- REGISTRO DE ROTAS ---
await fastify.register(healthRoutes, { prefix: '/api' })
await fastify.register(loginRoutes, { prefix: '/api/auth' })
await fastify.register(companyRoutes, { prefix: '/api/companies' })
await fastify.register(profileRoutes, { prefix: '/api/profile' })
await fastify.register(chatRoutes, { prefix: '/api' })
await fastify.register(chatMatiaRoutes, { prefix: '/api' })
await fastify.register(llmConfigRoutes, { prefix: '/api/llm-config' })
await fastify.register(messagesRoutes, { prefix: '/api/messages' })
await fastify.register(conversationsRoutes, { prefix: '/api/conversations' })
await fastify.register(conversationDocumentsRoutes, { prefix: '/api/conversation_documents' })
await fastify.register(documentsRoutes, { prefix: '/api/documents' })
await fastify.register(documentsTagsRoutes, { prefix: '/api/documents_tags' })
await fastify.register(documentsTagsRelationsRoutes, { prefix: '/api/documents_tags_relations' })
await fastify.register(documentsAnalysesRoutes, { prefix: '/api/documents_analyses' })
await fastify.register(activityLogsRoutes, { prefix: '/api/activity_logs' })
await fastify.register(userActivityLogsRoutes, { prefix: '/api/user_activity_log' })
await fastify.register(userRoleRoutes, { prefix: '/api/user_roles' })
await fastify.register(generatedDocumentRoutes, { prefix: '/api/generated-documents' })
await fastify.register(documentTemplateRoutes, { prefix: '/api/document-templates' })
await fastify.register(signatureRoutes, { prefix: '/api/signature' })
await fastify.register(textSnippetRoutes, { prefix: '/api/text-snippets' })

await fastify.register(swaggerUi, {
  routePrefix: '/docs',
})

// --- INICIALIZAÇÃO DO SERVIDOR ---
const start = async () => {
  try {
    await sequelize.authenticate()
    fastify.log.info('Conexão com o banco estabelecida com sucesso')

    setupAssociations()
    // O schema é mantido só por migrations (`npm run migrate`, rodado no deploy) — sem sync no boot.

    await fastify.ready()

    // Host 0.0.0.0 é fundamental para o Docker
    await fastify.listen({ port: 3002, host: '0.0.0.0' })

    fastify.log.info(`Servidor rodando em: ${process.env.FRONTEND_URL || 'http://localhost:3002'}`)
    fastify.log.info(`Documentação: ${process.env.FRONTEND_URL || 'http://localhost:3002'}/docs`)
  } catch (err) {
    fastify.log.error(err)
    process.exit(1)
  }
}

await start()