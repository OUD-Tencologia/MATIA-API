/**
 * Endereço do RAG (Api-Rag-Matia). Vem do .env (MATIA_RAG_BASE_URL):
 *   - VPS (Docker, rede compartilhada): http://api-rag:8001
 *   - Desenvolvimento local com túnel SSH: http://localhost:4001
 *     ssh -N -L 4001:127.0.0.1:4001 matia@192.168.17.16
 */
export function ragBaseUrl(): string {
    return (process.env['MATIA_RAG_BASE_URL'] || 'http://localhost:4001').replace(/\/$/, '')
}

function numeroDoEnv(nome: string, padrao: number): number {
    const valor = Number(process.env[nome])
    return Number.isFinite(valor) && valor > 0 ? valor : padrao
}

/**
 * Tempos máximos esperando o RAG (spec 003, research R4). A API RAG corta em 120 s (/ask) e
 * 900 s (documentos); aqui fica um pouco acima para o 504 da própria API chegar primeiro.
 */
export function ragTimeouts(): { askMs: number; documentMs: number } {
    return {
        askMs: numeroDoEnv('MATIA_RAG_TIMEOUT_MS', 130_000),
        documentMs: numeroDoEnv('MATIA_RAG_DOCUMENT_TIMEOUT_MS', 910_000),
    }
}

/** Limite de upload de documentos para análise (15 MB decimais, igual ao da API RAG). */
export function documentMaxBytes(): number {
    return numeroDoEnv('MATIA_DOCUMENT_MAX_BYTES', 15_000_000)
}

/** Tenant usado para o SUPER-ADMIN, que não pertence a uma empresa (mesmo valor no corpo e no cabeçalho). */
export const SUPER_ADMIN_TENANT = 'matia-super-admin'
