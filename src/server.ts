import './init.js';
import cors from '@fastify/cors'
import { corsOptions } from './config/cors.js'
import { audioWorkerEnabled } from './config/audio.js'
import { AudioWorker } from './services/audio/AudioWorker.js'
import { registerAudioJobHandlers } from './services/audio/registerAudioJobHandlers.js'
import { registerApiRoutes } from './routes/index.js'
import { trustProxyFromEnv } from './config/proxy.js'
import type { FastifyRequest, FastifyReply } from 'fastify';
import fastifyEnv from '@fastify/env'
import cookie from '@fastify/cookie';
import { rateLimitPlugin } from './plugins/ratelimit.js'
import multipart from '@fastify/multipart'

import authenticate from './plugins/authPlugin.js'
import type { FastifyInstance } from 'fastify'
import Fastify from 'fastify'
import { config } from 'dotenv'

// Carrega variáveis de ambiente ANTES de importar db.js
config()
// Fuso usado nas datas por extenso (ex.: "Local, 3 de dezembro de 2026") e nos logs
process.env.TZ = process.env.APP_TIMEZONE || 'America/Cuiaba'

// Importação da instância do Sequelize e Models
import sequelize from './db.js'
import {
  errorHandler,
  setupGlobalErrorHandlers,
} from './middleware/errorHandler.js'
import { helmetPlugin } from './plugins/helmet.js'
import { registerApiDocs, registerApiDocsUi } from './plugins/apiDocs.js'
import { cachePlugin } from './plugins/cachePlugin.js'
import { setupAssociations } from "./models/setupAssociations.js";


const trustProxy = trustProxyFromEnv(process.env['TRUST_PROXY'])

const fastify: FastifyInstance = Fastify({
  // Spec 004: IP real do cliente vindo do nginx (rate limit por cliente)
  trustProxy,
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
      // Spec 004: origens permitidas no CORS (lista separada por vírgula; vazia = só a mesma origem)
      CORS_ORIGINS: { type: 'string', default: '' },
      // Spec 004: proxies confiáveis para o IP real do cliente (nº de saltos ou IPs/CIDR; vazio = nenhum)
      TRUST_PROXY: { type: 'string', default: '' },
      // Spec 005: documentação interativa (/docs e /docs/json); desligada se não for "true" (produção)
      API_DOCS_ENABLED: { type: 'boolean', default: false },
      // Spec 007: áudio como prova (limites, termo e worker da fila de transcrição)
      AUDIO_MAX_BYTES: { type: 'number', default: 200000000 },
      AUDIO_MAX_DURATION_SECONDS: { type: 'number', default: 7200 },
      AUDIO_TERMS_VERSION: { type: 'string', default: '2026-12-19' },
      AUDIO_WORKER_ENABLED: { type: 'boolean', default: true },
      AUDIO_WORKER_CONCURRENCY: { type: 'number', default: 2 },
      AUDIO_WINDOW_SECONDS: { type: 'number', default: 900 },
      // Chave administrativa de documentos do RAG (DELETE /documents/{id}); sem ela a remoção no RAG é pulada
      MATIA_RAG_DOCUMENT_ADMIN_KEY: { type: 'string' },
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
await fastify.register(rateLimitPlugin, { behindProxy: trustProxy !== false })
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
await fastify.register(cors, corsOptions(process.env['CORS_ORIGINS'], fastify.log))

// --- SWAGGER/OPENAPI (spec 005: UI e JSON só com API_DOCS_ENABLED=true) ---
await registerApiDocs(fastify)

// --- REGISTRO DE ROTAS (lista única em routes/index.ts) ---
await registerApiRoutes(fastify)

// Spec 007: ao fechar o servidor, o worker de áudio espera os jobs em andamento (no-op se não iniciou)
fastify.addHook('onClose', async () => AudioWorker.stop())

await registerApiDocsUi(fastify, process.env['API_DOCS_ENABLED'] === 'true')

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

    // Spec 007: worker da fila de áudio (transcrição, reindexação e análise) dentro do processo
    if (audioWorkerEnabled()) {
      registerAudioJobHandlers()
      await AudioWorker.start()
    }
  } catch (err) {
    fastify.log.error(err)
    process.exit(1)
  }
}

await start()