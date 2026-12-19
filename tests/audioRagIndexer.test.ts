/** Spec 007, T047 — transcrição revisada no RAG, ligada só à conversa de origem (research R6). */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import sequelize from './helpers/registerAllModels.js'
import { minioStore } from './helpers/minioMock.js'
import { criarAudio, criarConversa, criarTranscricao } from './helpers/audioFixtures.js'
import AudioEvidence from '../src/models/AudioEvidence.js'
import AudioJob from '../src/models/AudioJob.js'
import ConversationDocuments from '../src/models/conversation_documents.js'
import Documents from '../src/models/documents.js'
import { AudioJobRepository } from '../src/repositories/AudioJobRepository.js'
import { RagClient } from '../src/services/rag/RagClient.js'
import { RagCallError } from '../src/services/rag/ragErrors.js'
import { AudioWorker } from '../src/services/audio/AudioWorker.js'
import { AudioRagIndexer, buildTranscriptText } from '../src/services/audio/AudioRagIndexer.js'

const upload = vi.spyOn(RagClient, 'documentsUpload')
const apagar = vi.spyOn(RagClient, 'documentsDelete')
let n = 0

beforeAll(async () => {
  await sequelize.sync({ force: true })
})
afterAll(async () => {
  await sequelize.close()
})
beforeEach(() => {
  upload.mockReset()
  apagar.mockReset()
  apagar.mockResolvedValue('deleted')
  upload.mockImplementation(async () => ({ document_id: `rag-${++n}`, status: 'completo' }))
  AudioWorker.resetForTests()
  AudioWorker.register('reindex', AudioRagIndexer)
})

async function audioRevisado() {
  const audio = await criarAudio({ status: 'revisado', original_name: 'ligacao.mp3', duration_ms: 600_000, sha256: 'b'.repeat(64) })
  await criarTranscricao(
    audio.id,
    [
      { start_ms: 0, speaker_key: 'S1', text: 'Alô?' },
      { start_ms: 192_000, speaker_key: 'S2', text: 'Eu paguei.' },
      { start_ms: 200_000, speaker_key: 'S2', text: '', inaudible: true },
    ],
    { nomes: { S2: 'Cliente — João' } }
  )
  await AudioJobRepository.enqueue({ audioId: audio.id, kind: 'reindex' })
  return audio
}

describe('TXT da transcrição', () => {
  it('cabeçalho com nome, duração e hash; linhas [hh:mm:ss] Nome: texto; [inaudível]', () => {
    const txt = buildTranscriptText({
      originalName: 'ligacao.mp3',
      durationMs: 600_000,
      sha256: 'b'.repeat(64),
      speakers: [
        { speaker_key: 'S1', auto_label: 'Falante 1', display_name: null },
        { speaker_key: 'S2', auto_label: 'Falante 2', display_name: 'Cliente — João' },
      ],
      segments: [
        { start_ms: 0, speaker_key: 'S1', text: 'Alô?', inaudible: false },
        { start_ms: 192_000, speaker_key: 'S2', text: 'Eu paguei.', inaudible: false },
        { start_ms: 200_000, speaker_key: 'S2', text: '', inaudible: true },
        { start_ms: 201_000, speaker_key: 'S1', text: 'mas o', inaudible: true },
      ],
    })
    expect(txt).toContain('"ligacao.mp3"')
    expect(txt).toContain('Duração: 00:10:00')
    expect(txt).toContain(`SHA-256 do arquivo original: ${'b'.repeat(64)}`)
    expect(txt).toContain('[00:00:00] Falante 1: Alô?')
    expect(txt).toContain('[00:03:12] Cliente — João: Eu paguei.')
    expect(txt).toContain('[00:03:20] Cliente — João: [inaudível]')
    expect(txt).toContain('[00:03:21] Falante 1: mas o [inaudível]')
  })
})

describe('job reindex', () => {
  it('envia text/plain ao RAG, grava a cópia, cria documents com audio_evidence_id e liga SÓ à conversa de origem', async () => {
    const audio = await audioRevisado()
    const outraConversa = await criarConversa(audio.owner_id, 'Outra')
    await AudioWorker.drain()

    expect(upload).toHaveBeenCalledTimes(1)
    const [arquivo, ctx] = upload.mock.calls[0]!
    expect(arquivo.mimeType).toBe('text/plain')
    expect(arquivo.buffer.toString('utf8')).toContain('[00:03:12] Cliente — João: Eu paguei.')
    expect(ctx).toMatchObject({ userId: audio.owner_id })
    expect(minioStore.has(`users/${audio.owner_id}/audios/${audio.id}/transcricao.txt`)).toBe(true)

    const a = (await AudioEvidence.findByPk(audio.id))!
    const doc = (await Documents.findByPk(a.rag_document_local_id!))!
    expect(doc.getDataValue('audio_evidence_id')).toBe(audio.id)
    expect(doc.getDataValue('status')).toBe('completo')
    expect(doc.getDataValue('rag_document_id')).toBe(`rag-${n}`)
    const vinculos = await ConversationDocuments.findAll({ where: { document_id: doc.getDataValue('id') } })
    expect(vinculos.map((v) => v.getDataValue('conversation_id'))).toEqual([audio.conversation_id])
    expect(vinculos.some((v) => v.getDataValue('conversation_id') === outraConversa)).toBe(false)
  })

  it('reindexar troca o rag_document_id na mesma linha e apaga o antigo no RAG', async () => {
    const audio = await audioRevisado()
    await AudioWorker.drain()
    const primeiro = (await AudioEvidence.findByPk(audio.id))!.rag_document_local_id!
    const ragAntigo = (await Documents.findByPk(primeiro))!.getDataValue('rag_document_id')

    await AudioJobRepository.enqueue({ audioId: audio.id, kind: 'reindex' })
    await AudioWorker.drain()

    const depois = (await AudioEvidence.findByPk(audio.id))!
    expect(depois.rag_document_local_id).toBe(primeiro)
    const ragNovo = (await Documents.findByPk(primeiro))!.getDataValue('rag_document_id')
    expect(ragNovo).not.toBe(ragAntigo)
    expect(apagar).toHaveBeenCalledWith(ragAntigo, expect.objectContaining({ userId: audio.owner_id }), expect.any(String))
    expect(await Documents.count({ where: { audio_evidence_id: audio.id } as any })).toBe(1)
    expect(await ConversationDocuments.count({ where: { document_id: primeiro } })).toBe(1)
  })

  it('RAG fora do ar → o job volta à fila e o status continua revisado', async () => {
    upload.mockRejectedValue(new RagCallError({ message: 'fora', statusCode: 503 } as any, 'retryable', 503))
    const audio = await audioRevisado()
    await AudioWorker.drain()
    const job = (await AudioJob.findOne({ where: { audio_id: audio.id, kind: 'reindex' } }))!
    expect(job.status).toBe('queued')
    expect(job.attempts).toBe(1)
    const a = (await AudioEvidence.findByPk(audio.id))!
    expect(a.status).toBe('revisado')
    expect(a.rag_document_local_id).toBeNull()
  })

  it('áudio que deixou de estar revisado não é indexado', async () => {
    const audio = await audioRevisado()
    await audio.update({ status: 'na_fila' })
    await AudioWorker.drain()
    expect(upload).not.toHaveBeenCalled()
  })

  it('unindex tira a transcrição do RAG, apaga documents, o vínculo e o TXT', async () => {
    const audio = await audioRevisado()
    await AudioWorker.drain()
    const a = (await AudioEvidence.findByPk(audio.id))!
    const docId = a.rag_document_local_id!
    await AudioRagIndexer.unindex(a)
    expect(apagar).toHaveBeenCalled()
    expect(await Documents.count({ where: { id: docId } as any })).toBe(0)
    expect(await ConversationDocuments.count({ where: { document_id: docId } })).toBe(0)
    expect((await AudioEvidence.findByPk(audio.id))!.rag_document_local_id).toBeNull()
    expect(minioStore.has(`users/${audio.owner_id}/audios/${audio.id}/transcricao.txt`)).toBe(false)
  })
})
