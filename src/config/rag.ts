/**
 * Endereço do RAG (Api-Rag-Matia). Vem do .env (MATIA_RAG_BASE_URL):
 *   - VPS (Docker, rede compartilhada): http://api-rag:8001
 *   - Desenvolvimento local com túnel SSH: http://localhost:4001
 *     ssh -N -L 4001:127.0.0.1:4001 matia@192.168.17.16
 */
export function ragBaseUrl(): string {
    return (process.env['MATIA_RAG_BASE_URL'] || 'http://localhost:4001').replace(/\/$/, '')
}
