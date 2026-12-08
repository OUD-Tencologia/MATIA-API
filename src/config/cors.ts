import type { FastifyCorsOptions } from '@fastify/cors'

/** Origens e cabeçalhos aceitos pelo navegador (extraído do server.ts para poder ser testado). */
export function corsOptions(): FastifyCorsOptions {
  return {
    origin: [
      'http://localhost:4200',
      'http://localhost:3000',
      'http://localhost:5173',
      'http://192.168.17.16',
      'https://matia-legal-ai.vercel.app',
      'https://www.matia.com.br',
      // Endereço público do front (ex.: https://192.168.17.16), definido no .env
      ...(process.env['FRONTEND_URL'] ? [process.env['FRONTEND_URL'].replace(/\/$/, '')] : []),
    ],
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    // Spec 003: Idempotency-Key identifica cada pergunta/upload; Retry-After indica quando tentar de novo
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Idempotency-Key'],
    exposedHeaders: ['Retry-After'],
    credentials: true,
    maxAge: 86400,
  }
}
