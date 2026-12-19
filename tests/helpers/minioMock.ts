/**
 * MinIO em memória para os testes (nenhum teste depende de rede — constituição, Princípio VI).
 *
 * Uso (vi.mock é içado para o topo do arquivo, por isso a fábrica importa este módulo):
 *   vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)
 *   import { minioStore } from './helpers/minioMock.js'
 */
import { vi } from 'vitest'

export const minioStore = new Map<string, { buffer: Buffer; contentType: string }>()

let seqObjeto = 0

export const MinioServiceMock = {
  uploadBuffer: vi.fn(async (buffer: Buffer, originalName: string, mimeType: string, userId: string, companyId?: string | null) => {
    const ext = originalName.includes('.') ? originalName.slice(originalName.lastIndexOf('.')) : ''
    const objectName = `documentos/${companyId ?? 'super-admin'}/${userId}/obj-${++seqObjeto}${ext}`
    minioStore.set(objectName, { buffer: Buffer.from(buffer), contentType: mimeType })
    return objectName
  }),
  uploadObjeto: vi.fn(async (objectName: string, buffer: Buffer, contentType: string) => {
    minioStore.set(objectName, { buffer: Buffer.from(buffer), contentType })
  }),
  uploadStream: vi.fn(async (objectName: string, stream: NodeJS.ReadableStream, contentType: string) => {
    const partes: Buffer[] = []
    for await (const p of stream as AsyncIterable<Buffer | string>) partes.push(Buffer.isBuffer(p) ? p : Buffer.from(p))
    minioStore.set(objectName, { buffer: Buffer.concat(partes), contentType })
  }),
  lerObjeto: vi.fn(async (objectName: string) => {
    const item = minioStore.get(objectName)
    if (!item) throw Object.assign(new Error(`NoSuchKey: ${objectName}`), { code: 'NoSuchKey' })
    // PassThrough (stream de bytes, como o do MinIO): Readable.from em modo objeto quebra o music-metadata
    const { PassThrough } = await import('node:stream')
    const stream = new PassThrough()
    stream.end(Buffer.from(item.buffer))
    return { stream, contentType: item.contentType, size: item.buffer.length }
  }),
  lerBuffer: vi.fn(async (objectName: string) => {
    const item = minioStore.get(objectName)
    if (!item) throw Object.assign(new Error(`NoSuchKey: ${objectName}`), { code: 'NoSuchKey' })
    return Buffer.from(item.buffer)
  }),
  getPresignedUrl: vi.fn(async (objectName: string, ttlSeconds = 900, downloadName?: string) => ({
    url: `https://minio.teste/${objectName}?ttl=${ttlSeconds}${downloadName ? `&name=${encodeURIComponent(downloadName)}` : ''}`,
    expires_at: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
  })),
  gerarUrlTemporaria: vi.fn(async (objectName: string) => `https://minio.teste/${objectName}?assinada`),
  deleteObject: vi.fn(async (objectName: string) => {
    minioStore.delete(objectName)
  }),
  deletar: vi.fn(async (objectName: string) => {
    minioStore.delete(objectName)
  }),
  deletePrefix: vi.fn(async (prefix: string) => {
    let n = 0
    for (const key of [...minioStore.keys()]) {
      if (key.startsWith(prefix)) {
        minioStore.delete(key)
        n++
      }
    }
    return n
  }),
}

export const minioModuleMock = { MinioService: MinioServiceMock }

export function resetMinio(): void {
  minioStore.clear()
  for (const fn of Object.values(MinioServiceMock)) fn.mockClear()
}
