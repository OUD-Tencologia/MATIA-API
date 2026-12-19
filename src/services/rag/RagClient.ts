/**
 * Único ponto de comunicação com a API RAG (spec 003, FR-026 / contracts B).
 *
 * Responsável por: endereço, chave do gateway, identidade (corpo + X-MATIA-*), Idempotency-Key,
 * X-Request-ID, tempos máximos e tradução de erros (RagCallError). Nenhum outro arquivo deve
 * chamar o RAG diretamente.
 */
import axios from 'axios'
import FormData from 'form-data'
import * as http from 'node:http'
import * as https from 'node:https'
import { ragBaseUrl, ragTimeouts, SUPER_ADMIN_TENANT } from '../../config/rag.js'
import { classifyRagError } from './ragErrors.js'

export interface RagIdentity {
    userId: string
    /** null para SUPER-ADMIN → tenant sintético `matia-super-admin` */
    companyId: string | null
}

export interface RagCallContext extends RagIdentity {
    requestId?: string
    /** Só em /ask e /documents/ask */
    idempotencyKey?: string
}

/** Corpo JSON devolvido pelo RAG (lido por ragMetadata e pelos services). */
export type RagJson = Record<string, unknown>

export interface RagUploadFile {
    buffer: Buffer
    filename: string
    mimeType: string
}

const agentes = {
    httpAgent: new http.Agent({ keepAlive: true }),
    httpsAgent: new https.Agent({ keepAlive: true }),
}

export function ragTenant(companyId: string | null): string {
    return companyId || SUPER_ADMIN_TENANT
}

function cabecalhos(ctx: RagCallContext): Record<string, string> {
    const h: Record<string, string> = {
        'X-API-Key': process.env['MATIA_RAG_API_KEY'] ?? '',
        'X-MATIA-Company-ID': ragTenant(ctx.companyId),
        'X-MATIA-User-ID': ctx.userId,
    }
    if (ctx.requestId) h['X-Request-ID'] = ctx.requestId
    if (ctx.idempotencyKey) h['Idempotency-Key'] = ctx.idempotencyKey
    return h
}

async function postar<T>(caminho: string, corpo: unknown, headers: Record<string, string>, timeout: number): Promise<T> {
    try {
        const resposta = await axios.post(`${ragBaseUrl()}${caminho}`, corpo, {
            headers,
            timeout,
            proxy: false,
            maxBodyLength: Infinity,
            maxContentLength: Infinity,
            ...agentes,
        })
        return resposta.data as T
    } catch (err) {
        throw classifyRagError(err)
    }
}

/** Corpo com a identidade do contexto (sempre igual à dos cabeçalhos) e a credencial do provedor. */
function comIdentidade(corpo: Record<string, unknown>, ctx: RagCallContext, clientApiKey: string | null) {
    return {
        ...corpo,
        company_id: ragTenant(ctx.companyId),
        user_id: ctx.userId,
        ...(clientApiKey ? { client_api_key: clientApiKey } : {}),
    }
}

export const RagClient = {
    /** POST /ask — pergunta jurídica (perfil normal, ~120 s na API). */
    async ask(corpo: Record<string, unknown>, ctx: RagCallContext, clientApiKey: string | null): Promise<RagJson> {
        return postar(
            '/ask',
            comIdentidade(corpo, ctx, clientApiKey),
            { ...cabecalhos(ctx), 'Content-Type': 'application/json' },
            ragTimeouts().askMs
        )
    },

    /** POST /documents/ask — pergunta sobre documentos (perfil documental, ~900 s na API). */
    async documentsAsk(corpo: Record<string, unknown>, ctx: RagCallContext, clientApiKey: string | null): Promise<RagJson> {
        return postar(
            '/documents/ask',
            comIdentidade(corpo, ctx, clientApiKey),
            { ...cabecalhos(ctx), 'Content-Type': 'application/json' },
            ragTimeouts().documentMs
        )
    },

    /** POST /documents/upload — indexação. O RAG não oferece idempotência no upload (sem a chave). */
    async documentsUpload(arquivo: RagUploadFile, ctx: RagCallContext, title?: string): Promise<RagJson> {
        const form = new FormData()
        form.append('file', arquivo.buffer, { filename: arquivo.filename, contentType: arquivo.mimeType })
        form.append('company_id', ragTenant(ctx.companyId))
        form.append('user_id', ctx.userId)
        form.append('title', title ?? arquivo.filename)
        const { idempotencyKey: _semChave, ...semChave } = ctx
        return postar('/documents/upload', form, { ...form.getHeaders(), ...cabecalhos(semChave) }, ragTimeouts().documentMs)
    },

    /**
     * DELETE /documents/{id} — remove um documento indexado (spec 007: transcrição reindexada ou
     * áudio excluído). É uma operação administrativa no RAG: exige MATIA_RAG_DOCUMENT_ADMIN_KEY.
     * Sem a chave, nada é chamado ('skipped'). Documento que o RAG já não tem (404) conta como removido.
     */
    async documentsDelete(ragDocumentId: string, ctx: RagCallContext, reason: string): Promise<'deleted' | 'skipped'> {
        const chaveAdmin = process.env['MATIA_RAG_DOCUMENT_ADMIN_KEY']
        if (!chaveAdmin) return 'skipped'
        const { idempotencyKey: _semChave, ...semChave } = ctx
        try {
            await axios.delete(`${ragBaseUrl()}/documents/${encodeURIComponent(ragDocumentId)}`, {
                headers: { ...cabecalhos(semChave), 'X-MATIA-Document-Admin-Key': chaveAdmin },
                params: { company_id: ragTenant(ctx.companyId), actor_user_id: ctx.userId, reason },
                timeout: ragTimeouts().askMs,
                proxy: false,
                ...agentes,
            })
            return 'deleted'
        } catch (err) {
            if ((err as { response?: { status?: number } })?.response?.status === 404) return 'deleted'
            throw classifyRagError(err)
        }
    },
}
