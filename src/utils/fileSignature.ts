/**
 * Tipo real do arquivo pelo conteúdo (spec 003, FR-016): o MIME declarado pelo navegador não basta.
 *   PDF  → começa com "%PDF-"
 *   PNG  → assinatura 89 50 4E 47 0D 0A 1A 0A
 *   JPEG → FF D8 FF
 *   TXT  → UTF-8 válido, sem byte NUL
 */
export type DetectedFileType = 'pdf' | 'png' | 'jpeg' | 'txt'

export const MIME_DO_TIPO: Record<DetectedFileType, string> = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpeg: 'image/jpeg',
    txt: 'text/plain',
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const comeca = (buf: Buffer, bytes: number[]) => buf.length >= bytes.length && bytes.every((b, i) => buf[i] === b)

export function detectFileType(buffer: Buffer): DetectedFileType | null {
    if (!buffer.length) return null
    if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf'
    if (comeca(buffer, PNG)) return 'png'
    if (comeca(buffer, [0xff, 0xd8, 0xff])) return 'jpeg'
    if (buffer.includes(0)) return null
    try {
        new TextDecoder('utf-8', { fatal: true }).decode(buffer)
        return 'txt'
    } catch {
        return null
    }
}

/** MIME declarado normalizado (alguns navegadores mandam image/jpg ou text/plain; charset=...). */
export function normalizeMime(mime: string | undefined): string {
    const base = (mime ?? '').split(';')[0]!.trim().toLowerCase()
    return base === 'image/jpg' || base === 'image/pjpeg' ? 'image/jpeg' : base
}
