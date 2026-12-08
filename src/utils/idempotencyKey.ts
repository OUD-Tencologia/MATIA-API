import { createHash } from 'node:crypto'
import { IdempotencyKeyRequiredError } from '../errors/errors.js'

/** Formato aceito para o cabeçalho Idempotency-Key (spec 003, data-model.md §1). */
const FORMATO_CHAVE = /^[A-Za-z0-9_-]{16,128}$/

/**
 * Lê e valida o cabeçalho `Idempotency-Key`. Ausente ou fora do formato: 400 IDEMPOTENCY_KEY_REQUIRED.
 */
export function readIdempotencyKey(headers: Record<string, string | string[] | undefined>): string {
    const bruto = headers['idempotency-key']
    const chave = (Array.isArray(bruto) ? bruto[0] : bruto)?.trim()
    if (!chave || !FORMATO_CHAVE.test(chave)) throw new IdempotencyKeyRequiredError()
    return chave
}

/** JSON canônico: chaves ordenadas em todos os níveis; `undefined` vira `null`. */
export function canonicalJson(valor: unknown): string {
    if (valor === undefined || valor === null) return 'null'
    if (Array.isArray(valor)) return `[${valor.map(canonicalJson).join(',')}]`
    if (typeof valor === 'object') {
        const obj = valor as Record<string, unknown>
        return `{${Object.keys(obj)
            .sort()
            .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
            .join(',')}}`
    }
    return JSON.stringify(valor)
}

/**
 * Impressão digital do pedido recebido do navegador (data-model.md §1 `request_fingerprint`):
 * SHA-256 do JSON canônico de `{ kind, ...payload }`. Mesma chave + impressão diferente = 409.
 */
export function requestFingerprint(kind: string, payload: Record<string, unknown>): string {
    return createHash('sha256').update(canonicalJson({ kind, ...payload })).digest('hex')
}
