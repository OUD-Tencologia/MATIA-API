/** Spec 007 — RagClient.documentsDelete: chave administrativa, identidade, 404 como removido, sem chave = pulado. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { axiosDelete } = vi.hoisted(() => ({ axiosDelete: vi.fn() }))
vi.mock('axios', () => ({ default: { delete: axiosDelete, post: vi.fn() }, delete: axiosDelete }))

import { RagClient } from '../src/services/rag/RagClient.js'

const ctx = { userId: 'user-1', companyId: 'empresa-1' }

describe('RagClient.documentsDelete', () => {
  beforeEach(() => {
    axiosDelete.mockReset()
    process.env['MATIA_RAG_BASE_URL'] = 'http://rag.teste'
    process.env['MATIA_RAG_API_KEY'] = 'gateway'
    process.env['MATIA_RAG_DOCUMENT_ADMIN_KEY'] = 'admin-docs'
  })
  afterEach(() => {
    delete process.env['MATIA_RAG_DOCUMENT_ADMIN_KEY']
  })

  it('chama DELETE /documents/{id} com a chave administrativa, a empresa, o usuário e o motivo', async () => {
    axiosDelete.mockResolvedValueOnce({ data: { deleted: true } })
    expect(await RagClient.documentsDelete('rag-doc-1', ctx, 'transcrição reindexada')).toBe('deleted')
    const [url, cfg] = axiosDelete.mock.calls[0]!
    expect(url).toBe('http://rag.teste/documents/rag-doc-1')
    expect(cfg.headers).toMatchObject({
      'X-API-Key': 'gateway',
      'X-MATIA-Company-ID': 'empresa-1',
      'X-MATIA-User-ID': 'user-1',
      'X-MATIA-Document-Admin-Key': 'admin-docs',
    })
    expect(cfg.params).toEqual({ company_id: 'empresa-1', actor_user_id: 'user-1', reason: 'transcrição reindexada' })
  })

  it('404 do RAG conta como removido', async () => {
    axiosDelete.mockRejectedValueOnce(Object.assign(new Error('404'), { response: { status: 404, data: {} } }))
    expect(await RagClient.documentsDelete('rag-doc-2', ctx, 'áudio excluído')).toBe('deleted')
  })

  it('outros erros são traduzidos (RagCallError)', async () => {
    axiosDelete.mockRejectedValueOnce(Object.assign(new Error('503'), { response: { status: 503, data: {} } }))
    await expect(RagClient.documentsDelete('rag-doc-3', ctx, 'áudio excluído')).rejects.toMatchObject({ name: 'RagCallError' })
  })

  it('sem MATIA_RAG_DOCUMENT_ADMIN_KEY não chama o RAG', async () => {
    delete process.env['MATIA_RAG_DOCUMENT_ADMIN_KEY']
    expect(await RagClient.documentsDelete('rag-doc-4', ctx, 'áudio excluído')).toBe('skipped')
    expect(axiosDelete).not.toHaveBeenCalled()
  })
})
