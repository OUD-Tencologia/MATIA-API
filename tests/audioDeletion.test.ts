/** Spec 007, T040 — exclusão do áudio (FR-035/FR-036, research R12). */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import { minioStore } from './helpers/minioMock.js'
import { BASE, aceitarTermo, buildAudioApp, enviar, novaConversa } from './helpers/audioApp.js'
import { criarAtor, criarTranscricao } from './helpers/audioFixtures.js'
import { wav } from './helpers/audioFiles.js'
import AudioEvidence from '../src/models/AudioEvidence.js'
import AudioAnalysis from '../src/models/AudioAnalysis.js'
import AudioEvidenceEvent from '../src/models/AudioEvidenceEvent.js'
import AudioJob from '../src/models/AudioJob.js'
import AudioSegment from '../src/models/AudioSegment.js'
import AudioSpeaker from '../src/models/AudioSpeaker.js'
import AudioTranscript from '../src/models/AudioTranscript.js'
import ConversationDocuments from '../src/models/conversation_documents.js'
import Documents from '../src/models/documents.js'
import GeneratedDocument from '../src/models/GeneratedDocument.js'
import { RagClient } from '../src/services/rag/RagClient.js'
import { ConversationService } from '../src/services/ConversationService.js'
import { ProfileService } from '../src/services/ProfileService.js'

let app: FastifyInstance
let atores: Actors
let seed = 1
const ragDelete = vi.spyOn(RagClient, 'documentsDelete')

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildAudioApp()
  atores = await createActors(app)
  await aceitarTermo(atores.userA.id)
})
afterAll(async () => {
  await app.close()
  await sequelize.close()
})
beforeEach(() => {
  ragDelete.mockReset()
  ragDelete.mockResolvedValue('deleted')
})

/** Áudio revisado, indexado no RAG, com análise, job e uma degravação exportada. */
async function audioCompleto(userId = atores.userA.id, auth = atores.userA.auth, companyId = atores.userA.companyId) {
  const conversa = await novaConversa(userId, companyId)
  const r = await enviar(app, auth, conversa, { buffer: wav(1, 8000, seed++) })
  const id = r.json().data.id as string
  await criarTranscricao(id, [{ start_ms: 0, text: 'Olá' }])
  const doc = await Documents.create({
    user_id: userId, original_name: 'Transcrição.txt', storage_path: `users/${userId}/audios/${id}/transcricao.txt`, file_type: 'text/plain',
    file_size: 10, status: 'completo', progress: 100, rag_document_id: `rag-${id}`, audio_evidence_id: id,
  } as any)
  await ConversationDocuments.create({ conversation_id: conversa, document_id: doc.getDataValue('id') })
  await AudioEvidence.update({ status: 'revisado', rag_document_local_id: doc.getDataValue('id') }, { where: { id } })
  await AudioAnalysis.create({ audio_id: id, objective: null, status: 'pronta', based_on_revision: 1 })
  minioStore.set(`users/${userId}/audios/${id}/transcricao.txt`, { buffer: Buffer.from('x'), contentType: 'text/plain' })
  const gerado = await GeneratedDocument.create({
    owner_id: userId, conversation_id: conversa, template_name_snapshot: 'Padrão', title: 'Degravação', filename: 'degravacao.docx',
    legal_doc_type: 'degravacao', included_signature: false, storage_key: `users/${userId}/generated/x-${id}.docx`, file_size: 100, audio_evidence_id: id,
  } as any)
  return { id, conversa, documentoId: doc.getDataValue('id') as string, geradoId: gerado.id }
}

async function semRastro(id: string) {
  expect(await AudioEvidence.count({ where: { id } })).toBe(0)
  expect(await AudioTranscript.count({ where: { audio_id: id } })).toBe(0)
  expect(await AudioSpeaker.count({ where: { audio_id: id } })).toBe(0)
  expect(await AudioAnalysis.count({ where: { audio_id: id } })).toBe(0)
  expect(await AudioJob.count({ where: { audio_id: id } })).toBe(0)
  expect(await Documents.count({ where: { audio_evidence_id: id } as any })).toBe(0)
  expect([...minioStore.keys()].some((k) => k.includes(`/audios/${id}/`))).toBe(false)
}

describe('exclusão do áudio', () => {
  it('DELETE /:id apaga tudo, remove do RAG, mantém a degravação e registra o evento', async () => {
    const a = await audioCompleto()
    const segmentosAntes = await AudioSegment.count()
    const r = await app.inject({ method: 'DELETE', url: `${BASE}/${a.id}`, headers: atores.userA.auth })
    expect(r.statusCode).toBe(204)
    await semRastro(a.id)
    expect(await AudioSegment.count()).toBeLessThan(segmentosAntes)
    expect(await ConversationDocuments.count({ where: { document_id: a.documentoId } })).toBe(0)
    expect(ragDelete).toHaveBeenCalledWith(`rag-${a.id}`, expect.objectContaining({ userId: atores.userA.id }), expect.any(String))
    const gerado = await GeneratedDocument.findByPk(a.geradoId)
    expect(gerado).not.toBeNull()
    expect(gerado!.audio_evidence_id).toBeNull()
    const ev = await AudioEvidenceEvent.findOne({ where: { audio_id: a.id, event: 'deleted' } })
    expect(ev!.user_id).toBe(atores.userA.id)
    expect(ev!.meta).toMatchObject({ sha256: expect.any(String) })
  })

  it('falha do RAG não impede a exclusão local', async () => {
    const a = await audioCompleto()
    ragDelete.mockRejectedValue(new Error('RAG fora do ar'))
    const r = await app.inject({ method: 'DELETE', url: `${BASE}/${a.id}`, headers: atores.userA.auth })
    expect(r.statusCode).toBe(204)
    await semRastro(a.id)
  })

  it('jobs em andamento são cancelados antes da exclusão', async () => {
    const a = await audioCompleto()
    const cancelar = vi.spyOn((await import('../src/repositories/AudioJobRepository.js')).AudioJobRepository, 'cancelForAudio')
    await app.inject({ method: 'DELETE', url: `${BASE}/${a.id}`, headers: atores.userA.auth })
    expect(cancelar).toHaveBeenCalledWith(a.id)
    cancelar.mockRestore()
  })

  it('excluir a conversa remove os áudios dela', async () => {
    const a = await audioCompleto()
    await ConversationService.delete(a.conversa)
    await semRastro(a.id)
    expect(await AudioEvidenceEvent.count({ where: { audio_id: a.id, event: 'deleted' } })).toBe(1)
  })

  it('excluir o usuário remove os áudios dele (RAG, registros e arquivos)', async () => {
    const dono = await criarAtor(app, 'USER', atores.userA.companyId)
    await aceitarTermo(dono.id)
    const a = await audioCompleto(dono.id, dono.auth, dono.companyId)
    await ProfileService.excluir(dono.id, 'SUPER-ADMIN', null)
    await semRastro(a.id)
    expect(ragDelete).toHaveBeenCalledWith(`rag-${a.id}`, expect.anything(), expect.any(String))
  })
})
