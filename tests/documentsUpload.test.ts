/**
 * Spec 003 — US4 (FR-006, FR-016 a FR-019): upload até 15.000.000 bytes, tipo conferido pelo
 * conteúdo, recusa antes do armazenamento, nenhum órfão no MinIO, upload idempotente.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { axiosPost } = vi.hoisted(() => ({ axiosPost: vi.fn() }))
vi.mock('axios', () => ({ default: { post: axiosPost }, post: axiosPost }))
vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import { multipart } from './helpers/multipartBody.js'
import { MinioServiceMock, minioStore, resetMinio } from './helpers/minioMock.js'
import documentsRoutes from '../src/routes/documentsRoutes.js'
import Documents from '../src/models/documents.js'
import Profile from '../src/models/profile.js'
import RagOperation from '../src/models/RagOperation.js'
import { DocumentRepository } from '../src/repositories/DocumentRepository.js'

let app: FastifyInstance
let a: Actors
let seq = 0
const novaChave = () => `chave-upload-${String(++seq).padStart(8, '0')}`

const LIMITE = 15_000_000
const pdf = (tamanho = 64) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(Math.max(0, tamanho - 9), 0x20)])
const png = () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

const ragOk = (id = `rag-doc-${seq}`) => ({
    data: {
        document_id: id, filename: 'peca.pdf', status: 'completed', chunks_created: 4,
        metadata: { usage: { embedding: { total_tokens: 50 } }, cost: { total: { usd: 0.001, brl: null, pricing_status: 'priced' } } },
    },
})

function enviar(buffer: Buffer, opts: { chave?: string | null; contentType?: string; filename?: string } = {}) {
    const corpo = multipart({}, { file: { buffer, filename: opts.filename ?? 'peca.pdf', contentType: opts.contentType ?? 'application/pdf' } })
    const chave = opts.chave === undefined ? novaChave() : opts.chave
    return app.inject({
        method: 'POST', url: '/api/documents/upload',
        headers: { ...a.userA.auth, ...corpo.headers, ...(chave ? { 'idempotency-key': chave } : {}) },
        payload: corpo.payload,
    })
}

beforeAll(async () => {
    await sequelize.sync({ force: true })
    app = await buildTestApp(async (f) => { await f.register(documentsRoutes, { prefix: '/documents' }) }, '/api')
    a = await createActors(app)
})
afterAll(async () => { await app.close(); await sequelize.close() })
beforeEach(() => { axiosPost.mockReset(); resetMinio() })

describe('Limite de tamanho', () => {
    it('exatamente 15.000.000 bytes → 201', async () => {
        axiosPost.mockResolvedValueOnce(ragOk())
        const res = await enviar(pdf(LIMITE))
        expect(res.statusCode).toBe(201)
        expect(minioStore.size).toBe(1)
    })

    it('15.000.001 bytes → 413 FILE_TOO_LARGE, sem MinIO nem RAG', async () => {
        const res = await enviar(pdf(LIMITE + 1))
        expect(res.statusCode).toBe(413)
        expect(res.json().error).toMatchObject({ code: 'FILE_TOO_LARGE', details: { max_bytes: LIMITE } })
        expect(axiosPost).not.toHaveBeenCalled()
        expect(MinioServiceMock.uploadBuffer).not.toHaveBeenCalled()
    })
})

describe('Tipo pelo conteúdo', () => {
    it('declarado PDF com conteúdo PNG → 415, sem MinIO nem RAG', async () => {
        const res = await enviar(png(), { contentType: 'application/pdf' })
        expect(res.statusCode).toBe(415)
        expect(res.json().error.code).toBe('UNSUPPORTED_MEDIA_TYPE')
        expect(axiosPost).not.toHaveBeenCalled()
        expect(MinioServiceMock.uploadBuffer).not.toHaveBeenCalled()
    })

    it('DOCX (zip) → 415', async () => {
        const res = await enviar(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0]), { contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', filename: 'a.docx' })
        expect(res.statusCode).toBe(415)
    })

    it('PNG, JPEG (image/jpg) e TXT válidos são aceitos', async () => {
        axiosPost.mockResolvedValue(ragOk())
        expect((await enviar(png(), { contentType: 'image/png', filename: 'a.png' })).statusCode).toBe(201)
        expect((await enviar(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]), { contentType: 'image/jpg', filename: 'a.jpg' })).statusCode).toBe(201)
        expect((await enviar(Buffer.from('Cláusula primeira.'), { contentType: 'text/plain', filename: 'a.txt' })).statusCode).toBe(201)
    })

    it('sem Idempotency-Key → 400 antes de ler o arquivo', async () => {
        const res = await enviar(pdf(), { chave: null })
        expect(res.statusCode).toBe(400)
        expect(res.json().error.code).toBe('IDEMPOTENCY_KEY_REQUIRED')
        expect(axiosPost).not.toHaveBeenCalled()
    })
})

describe('Sem resíduos', () => {
    it('RAG recusa (415/413/422) → nada no MinIO nem no banco', async () => {
        const antes = await Documents.count()
        axiosPost.mockRejectedValueOnce(Object.assign(new Error('413'), { response: { status: 413, data: { detail: 'Páginas demais.' } } }))
        const res = await enviar(pdf())
        expect(res.statusCode).toBe(413)
        expect(res.json().error.code).toBe('RAG_BUDGET_EXCEEDED')
        expect(MinioServiceMock.uploadBuffer).not.toHaveBeenCalled()
        expect(minioStore.size).toBe(0)
        expect(await Documents.count()).toBe(antes)
    })

    it('MinIO OK mas o banco falha → o objeto é removido (compensação) e a operação fica incerta', async () => {
        const chave = novaChave()
        axiosPost.mockResolvedValueOnce(ragOk())
        const espiao = vi.spyOn(DocumentRepository, 'salvarDocumento').mockRejectedValueOnce(new Error('banco fora'))
        const res = await enviar(pdf(), { chave })
        espiao.mockRestore()

        expect(res.statusCode).toBe(504)
        expect(MinioServiceMock.uploadBuffer).toHaveBeenCalledTimes(1)
        expect(MinioServiceMock.deletar).toHaveBeenCalledTimes(1)
        expect(minioStore.size).toBe(0)
        expect((await RagOperation.findOne({ where: { idempotency_key: chave } }))!.status).toBe('uncertain')
    })
})

describe('Idempotência e resposta', () => {
    it('mesma chave 2× → 1 upload ao RAG, 1 objeto, 1 documento; consumo contado 1 vez', async () => {
        const chave = novaChave()
        const docsAntes = await Documents.count()
        const pendentesAntes = Number((await Profile.findByPk(a.userA.id))!.get('consultas_custo_pendente'))
        axiosPost.mockResolvedValueOnce(ragOk('rag-doc-unico'))

        const r1 = await enviar(pdf(), { chave })
        const r2 = await enviar(pdf(), { chave })
        expect(r1.statusCode).toBe(201)
        expect(r2.statusCode).toBe(200)
        expect(r2.json().data.document_id).toBe(r1.json().data.document_id)
        expect(r2.json().data.operation.replayed).toBe(true)
        expect(axiosPost).toHaveBeenCalledTimes(1)
        expect(minioStore.size).toBe(1)
        expect(await Documents.count()).toBe(docsAntes + 1)
        expect(Number((await Profile.findByPk(a.userA.id))!.get('consultas_custo_pendente'))).toBe(pendentesAntes + 1)
    })

    it('mesma chave com outro arquivo → 409 IDEMPOTENCY_KEY_CONFLICT', async () => {
        const chave = novaChave()
        axiosPost.mockResolvedValueOnce(ragOk())
        await enviar(pdf(64), { chave })
        const res = await enviar(pdf(128), { chave })
        expect(res.statusCode).toBe(409)
        expect(res.json().error.code).toBe('IDEMPOTENCY_KEY_CONFLICT')
    })

    it('resposta sem rag_document_id, com ID local, operation, custo null (não 0); X-MATIA-* no RAG', async () => {
        axiosPost.mockResolvedValueOnce(ragOk('rag-doc-secreto'))
        const res = await enviar(pdf())
        const data = res.json().data
        expect(res.body).not.toContain('rag-doc-secreto')
        expect(data).not.toHaveProperty('rag_document_id')
        expect(await Documents.findByPk(data.document_id)).not.toBeNull()
        expect(data.operation).toMatchObject({ status: 'completed', replayed: false })
        expect(data.cost.total.brl).toBeNull()
        expect(data.chunks_created).toBe(4)

        const [, , cfg] = axiosPost.mock.calls[0]!
        expect(cfg.headers['X-MATIA-User-ID']).toBe(a.userA.id)
        expect(cfg.headers['X-MATIA-Company-ID']).toBe(a.userA.companyId)
    })
})
