import * as Minio from 'minio'
import { randomUUID } from 'crypto'
import path from 'path'
import { Logger } from '../utils/logger.js'

const log = new Logger()

// Cliente Interno: Usado para salvar/deletar arquivos na rede interna do Docker
const minioClient = new Minio.Client({
    endPoint: process.env.MINIO_ENDPOINT || 'minio',
    port: parseInt(process.env.MINIO_PORT || '9000'),
    useSSL: process.env.MINIO_USE_SSL === 'true',
    accessKey: process.env.MINIO_ROOT_USER || 'admin',
    secretKey: process.env.MINIO_ROOT_PASSWORD || 'admin123456',
})

// Cliente Público: usado SÓ para assinar URLs que o navegador abre. A assinatura inclui o host,
// então ele precisa ser o endereço que o usuário acessa:
//   - VPS com HTTPS no nginx: MINIO_PUBLIC_HOST=<ip/domínio>, MINIO_PUBLIC_PORT=443, MINIO_PUBLIC_USE_SSL=true
//   - desenvolvimento local:  MINIO_PUBLIC_HOST=localhost, MINIO_PUBLIC_PORT=9000
// Sem MINIO_PUBLIC_HOST, usa o endereço interno (só funciona se o navegador alcançar o mesmo host).
const publicMinioClient = new Minio.Client({
    endPoint: process.env.MINIO_PUBLIC_HOST || process.env.MINIO_ENDPOINT || 'localhost',
    port: parseInt(process.env.MINIO_PUBLIC_PORT || process.env.MINIO_PORT || '9000'),
    useSSL: (process.env.MINIO_PUBLIC_USE_SSL ?? process.env.MINIO_USE_SSL) === 'true',
    accessKey: process.env.MINIO_ROOT_USER || 'admin',
    secretKey: process.env.MINIO_ROOT_PASSWORD || 'admin123456',
    // Região fixa: assinar a URL não precisa consultar o servidor
    region: process.env.MINIO_REGION || 'us-east-1',
})

const BUCKET = process.env.MINIO_BUCKET || 'matia-documentos'

async function garantirBucket() {
    try {
        const existe = await minioClient.bucketExists(BUCKET)
        if (!existe) {
            await minioClient.makeBucket(BUCKET)
            log.info(`[MinioService] Bucket "${BUCKET}" criado`)
        }
    } catch (err) {
        log.error('[MinioService] Erro ao verificar/criar bucket', err as Error)
    }
}

// Nos testes não há MinIO
if (process.env.NODE_ENV !== 'test') garantirBucket()

export class MinioService {

    static async uploadBuffer(
        buffer: Buffer,
        originalName: string,
        mimeType: string,
        userId: string,
        companyId?: string | null
    ): Promise<string> {
        const ext = path.extname(originalName)
        const pasta = companyId ? companyId : 'super-admin'
        const objectName = `documentos/${pasta}/${userId}/${randomUUID()}${ext}`

        await minioClient.putObject(BUCKET, objectName, buffer, buffer.length, {
            'Content-Type': mimeType,
            'X-Original-Name': encodeURIComponent(originalName),
        })

        log.info('[MinioService] Arquivo salvo', { objectName })
        return objectName
    }

    /**
     * Faz upload de um PDF gerado pela IA
     * Organização: pdfs/{company_id ou super-admin}/{user_id}/{uuid}.pdf
     */
    static async uploadPdfBuffer(
        buffer: Buffer,
        fileName: string,
        userId: string,
        companyId?: string | null
    ): Promise<{ objectName: string; url: string }> {
        const pasta = companyId ? companyId : 'super-admin'
        const objectName = `pdfs/${pasta}/${userId}/${randomUUID()}-${fileName}`

        await minioClient.putObject(BUCKET, objectName, buffer, buffer.length, {
            'Content-Type': 'application/pdf',
        })

        log.info('[MinioService] PDF salvo', { objectName })

        // A URL assinada expira; o objectName fica salvo na mensagem para gerar outra depois
        return { objectName, url: await this.gerarUrlTemporaria(objectName, 3600) }
    }

    static async gerarUrlTemporaria(objectName: string, expiracaoSegundos: number = 3600): Promise<string> {
        // MÁGICA AQUI: Usando o publicMinioClient, o SDK gera a assinatura matemática perfeita
        // baseada no IP da VPS, fazendo com que o MinIO aceite o download sem dar erro de Signature Mismatch!
        return await publicMinioClient.presignedGetObject(BUCKET, objectName, expiracaoSegundos)
    }

    /** Grava um objeto com nome definido pelo chamador (ex.: avatars/<user>/<uuid>.jpg). */
    static async uploadObjeto(objectName: string, buffer: Buffer, mimeType: string): Promise<void> {
        await minioClient.putObject(BUCKET, objectName, buffer, buffer.length, { 'Content-Type': mimeType })
    }

    /**
     * Spec 007: grava um stream de tamanho desconhecido (áudio de até 200 MB) sem juntar em memória.
     * Quem chama calcula o hash e o tamanho no caminho do stream.
     */
    static async uploadStream(objectName: string, stream: NodeJS.ReadableStream, mimeType: string): Promise<void> {
        await minioClient.putObject(BUCKET, objectName, stream as any, undefined, { 'Content-Type': mimeType })
    }

    /** Lê um objeto pela rede interna (para servir pela própria API). */
    static async lerObjeto(objectName: string) {
        const stat = await minioClient.statObject(BUCKET, objectName)
        const stream = await minioClient.getObject(BUCKET, objectName)
        return { stream, contentType: stat.metaData?.['content-type'] as string | undefined, size: stat.size }
    }

    static async deletar(objectName: string): Promise<void> {
        await minioClient.removeObject(BUCKET, objectName)
        log.info('[MinioService] Arquivo removido', { objectName })
    }

    // ─── Spec 001: chaves por dono (users/{userId}/...) ──────────────────

    /** Lê o objeto inteiro em memória (templates .docx, logos, imagens de assinatura — poucos MB). */
    static async lerBuffer(objectName: string): Promise<Buffer> {
        const stream = await minioClient.getObject(BUCKET, objectName)
        const partes: Buffer[] = []
        for await (const parte of stream) partes.push(Buffer.isBuffer(parte) ? parte : Buffer.from(parte))
        return Buffer.concat(partes)
    }

    /**
     * URL temporária (padrão 15 min) para o navegador baixar o objeto.
     * Com `downloadName`, o arquivo baixa com esse nome (Content-Disposition).
     */
    static async getPresignedUrl(
        objectName: string,
        ttlSeconds = 900,
        downloadName?: string
    ): Promise<{ url: string; expires_at: string }> {
        const headers = downloadName
            ? { 'response-content-disposition': contentDisposition(downloadName) }
            : undefined
        const url = await publicMinioClient.presignedGetObject(BUCKET, objectName, ttlSeconds, headers)
        return { url, expires_at: new Date(Date.now() + ttlSeconds * 1000).toISOString() }
    }

    /** Remove o objeto sem lançar erro se ele não existir mais (exclusões em cascata). */
    static async deleteObject(objectName: string): Promise<void> {
        try {
            await minioClient.removeObject(BUCKET, objectName)
        } catch (err) {
            log.warn('[MinioService] Falha ao remover objeto', { objectName, error: (err as Error).message })
        }
    }

    /** Remove todos os objetos sob um prefixo (ex.: users/{id}/ ao excluir um usuário). */
    static async deletePrefix(prefix: string): Promise<number> {
        const nomes: string[] = []
        const stream = minioClient.listObjectsV2(BUCKET, prefix, true)
        for await (const item of stream as AsyncIterable<{ name?: string }>) {
            if (item.name) nomes.push(item.name)
        }
        if (nomes.length) await minioClient.removeObjects(BUCKET, nomes)
        return nomes.length
    }
}

/** Content-Disposition com nome UTF-8 (RFC 5987) e fallback ASCII. */
export function contentDisposition(nome: string): string {
    const ascii = nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')
    return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nome)}`
}