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

// ─────────────────────────────────────────────
// Spec 007 — áudio como prova: tipo pelo conteúdo (research R4)
// ─────────────────────────────────────────────

export type DetectedAudioType = 'ogg' | 'mp3' | 'm4a' | 'wav' | 'webm'

export const AUDIO_MIME: Record<DetectedAudioType, string> = {
    ogg: 'audio/ogg',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    wav: 'audio/wav',
    webm: 'audio/webm',
}

export const AUDIO_EXTENSION: Record<DetectedAudioType, string> = {
    ogg: 'ogg',
    mp3: 'mp3',
    m4a: 'm4a',
    wav: 'wav',
    webm: 'webm',
}

/** Bytes do início do arquivo necessários para reconhecer o tipo. */
export const AUDIO_SNIFF_BYTES = 64

/** Marcas `ftyp` de MP4/M4A (áudio e contêineres comuns gravados por celulares e WhatsApp). */
const FTYP_BRANDS = new Set(['M4A ', 'M4B ', 'mp41', 'mp42', 'isom', 'iso2', 'iso5', 'dash', '3gp4', '3gp5', '3g2a', 'MSNV', 'qt  '])

/**
 * Tipo do áudio pelo conteúdo:
 *   OGG  → "OggS"                       (WhatsApp .opus/.ogg)
 *   MP3  → "ID3" ou frame MPEG FF Ex/Fx
 *   M4A  → "....ftyp" + marca conhecida
 *   WAV  → "RIFF....WAVE"
 *   WEBM → EBML 1A 45 DF A3
 */
export function detectAudioType(head: Buffer): DetectedAudioType | null {
    if (head.length < 4) return null
    const ascii = (ini: number, fim: number) => head.subarray(ini, fim).toString('latin1')
    if (ascii(0, 4) === 'OggS') return 'ogg'
    if (ascii(0, 3) === 'ID3') return 'mp3'
    // Frame MPEG sem ID3: 11 bits de sincronismo + versão/camada válidas (camada III/II/I)
    if (head[0] === 0xff && (head[1]! & 0xe0) === 0xe0 && (head[1]! & 0x06) !== 0) return 'mp3'
    if (head.length >= 12 && ascii(4, 8) === 'ftyp' && FTYP_BRANDS.has(ascii(8, 12))) return 'm4a'
    if (head.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'wav'
    if (comeca(head, [0x1a, 0x45, 0xdf, 0xa3])) return 'webm'
    return null
}

/** MIME declarado que o navegador pode mandar para cada tipo (o declarado é conferido com o conteúdo). */
const DECLARADOS_ACEITOS: Record<DetectedAudioType, string[]> = {
    ogg: ['audio/ogg', 'audio/opus', 'application/ogg', 'audio/x-opus+ogg', 'video/ogg'],
    mp3: ['audio/mpeg', 'audio/mp3', 'audio/mpeg3', 'audio/x-mpeg-3', 'audio/x-mp3'],
    m4a: ['audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac', 'video/mp4', 'audio/3gpp', 'video/3gpp'],
    wav: ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'],
    webm: ['audio/webm', 'video/webm'],
}

/**
 * O declarado combina com o conteúdo? `application/octet-stream` e vazio são aceitos (alguns
 * navegadores não reconhecem .opus); o tipo gravado é sempre o detectado.
 */
export function declaredAudioMatches(tipo: DetectedAudioType, declarado: string | undefined): boolean {
    const mime = normalizeMime(declarado)
    if (!mime || mime === 'application/octet-stream') return true
    return DECLARADOS_ACEITOS[tipo].includes(mime)
}
