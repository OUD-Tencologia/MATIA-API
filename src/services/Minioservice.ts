import * as Minio from 'minio'
import { randomUUID } from 'crypto'
import path from 'path'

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
//   - hoje (http):        MINIO_PUBLIC_HOST=192.168.17.16, porta 9000 (MinIO exposto direto)
//   - com HTTPS no nginx: MINIO_PUBLIC_PORT=443, MINIO_PUBLIC_USE_SSL=true (nginx repassa /<bucket>/ ao MinIO)
const publicMinioClient = new Minio.Client({
    endPoint: process.env.MINIO_PUBLIC_HOST || '192.168.17.16',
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
            console.log(`[MinioService] Bucket "${BUCKET}" criado com sucesso.`)
        }
    } catch (err) {
        console.error('[MinioService] Erro ao verificar/criar bucket:', err)
    }
}

garantirBucket()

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

        console.log(`[MinioService] Arquivo salvo: ${objectName}`)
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

        console.log(`[MinioService] PDF salvo: ${objectName}`)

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

    /** Lê um objeto pela rede interna (para servir pela própria API). */
    static async lerObjeto(objectName: string) {
        const stat = await minioClient.statObject(BUCKET, objectName)
        const stream = await minioClient.getObject(BUCKET, objectName)
        return { stream, contentType: stat.metaData?.['content-type'] as string | undefined, size: stat.size }
    }

    static async deletar(objectName: string): Promise<void> {
        await minioClient.removeObject(BUCKET, objectName)
        console.log(`[MinioService] Arquivo removido: ${objectName}`)
    }
}