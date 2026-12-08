import type { FastifyCorsOptions } from '@fastify/cors'

/**
 * CORS_ORIGINS (spec 004, data-model.md §Configuração nova): origens aceitas pelo navegador, separadas por
 * vírgula. Espaços e barra final são ignorados. Ex.: "https://192.168.17.16,http://localhost:4200".
 */
export function parseCorsOrigins(valor: string | undefined): string[] {
  return (valor ?? '')
    .split(',')
    .map((origem) => origem.trim().replace(/\/+$/, ''))
    .filter(Boolean)
}

/**
 * Opções do @fastify/cors. Só as origens de CORS_ORIGINS recebem Access-Control-Allow-Origin (contracts/api.md
 * A.5). Vazio: nenhuma origem cruzada (o front servido pelo mesmo endereço, como na VPS, continua funcionando)
 * e um aviso no log, porque o front em outra origem (ex.: `ng serve`) deixa de conseguir chamar a API.
 */
export function corsOptions(
  valor: string | undefined = process.env['CORS_ORIGINS'],
  log: { warn: (msg: string) => void } = console
): FastifyCorsOptions {
  const origens = parseCorsOrigins(valor)
  if (origens.length === 0) {
    log.warn('[CORS] CORS_ORIGINS vazio: nenhuma origem cruzada é aceita (só a mesma origem)')
  }
  return {
    origin: origens.length > 0 ? origens : false,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    // Spec 003: Idempotency-Key identifica cada pergunta/upload; Retry-After indica quando tentar de novo
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Idempotency-Key'],
    exposedHeaders: ['Retry-After'],
    credentials: true,
    maxAge: 86400,
  }
}
