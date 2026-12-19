/**
 * Spec 007 — áudio como prova. Limites e worker vêm do .env (constituição, Princípio I).
 * Todas as variáveis estão declaradas no schema do @fastify/env (server.ts) e em .env.example.
 */
function numeroDoEnv(nome: string, padrao: number): number {
    const valor = Number(process.env[nome])
    return Number.isFinite(valor) && valor > 0 ? valor : padrao
}

/** Tamanho máximo do arquivo de áudio (bytes; 200 MB decimais). */
export function audioMaxBytes(): number {
    return numeroDoEnv('AUDIO_MAX_BYTES', 200_000_000)
}

/** Duração máxima do áudio (segundos; 2 h). */
export function audioMaxDurationSeconds(): number {
    return numeroDoEnv('AUDIO_MAX_DURATION_SECONDS', 7200)
}

/** Versão vigente do termo de uso de áudio (FR-001a). Trocar a versão pede novo aceite. */
export function audioTermsVersion(): string {
    return (process.env['AUDIO_TERMS_VERSION'] || '2026-12-19').trim()
}

/** Liga o worker da fila de áudio (desligado nos testes). */
export function audioWorkerEnabled(): boolean {
    const valor = process.env['AUDIO_WORKER_ENABLED']
    if (valor === undefined || valor === '') return process.env['NODE_ENV'] !== 'test'
    return valor === 'true'
}

/** Jobs de áudio processados ao mesmo tempo. */
export function audioWorkerConcurrency(): number {
    return Math.floor(numeroDoEnv('AUDIO_WORKER_CONCURRENCY', 2))
}

/** Tamanho da janela de transcrição (segundos; research R2). */
export function audioWindowSeconds(): number {
    return Math.floor(numeroDoEnv('AUDIO_WINDOW_SECONDS', 900))
}

/** Sobreposição entre janelas (segundos), para não cortar fala na borda. */
export const AUDIO_WINDOW_OVERLAP_SECONDS = 10

/** Limite de arquivo aceito pela API de transcrição da OpenAI (25 MB). */
export const OPENAI_MAX_AUDIO_BYTES = 25 * 1024 * 1024
