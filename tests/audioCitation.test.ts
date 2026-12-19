/** Spec 007, T064 + T065 — citações de áudio nas respostas e nas peças (research R8). */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import sequelize from './helpers/registerAllModels.js'
import { minioStore } from './helpers/minioMock.js'
import { criarAudio, criarConversa, criarDono, criarTranscricao } from './helpers/audioFixtures.js'
import ConversationDocuments from '../src/models/conversation_documents.js'
import Documents from '../src/models/documents.js'
import LlmConfig from '../src/models/LlmConfig.js'
import Messages from '../src/models/messages.js'
import { RagClient } from '../src/services/rag/RagClient.js'
import { DocumentService } from '../src/services/DocumentService.js'
import { GeneratedDocumentService, anexosDeAudio } from '../src/services/GeneratedDocumentService.js'
import { inspectDocx } from './helpers/docxInspect.js'
import { AUDIO_CITATION_INSTRUCTION, verifyAudioCitations, type CitationAudio } from '../src/services/audio/AudioCitationVerifier.js'

const seg = (start_ms: number, text: string, extra: Partial<CitationAudio['segments'][number]> = {}) => ({
  start_ms,
  end_ms: null,
  text,
  inaudible: false,
  speaker_key: 'S1',
  ...extra,
})

const AUDIO_A: CitationAudio = {
  audioId: 'a1',
  originalName: 'ligacao.mp3',
  durationMs: 600_000,
  segments: [seg(0, 'Alô?'), seg(192_000, 'Eu paguei tudo em março, pode conferir.'), seg(200_000, 'Vou dar baixa amanhã.')],
}
const AUDIO_B: CitationAudio = { audioId: 'b1', originalName: 'reuniao.m4a', durationMs: 300_000, segments: [seg(60_000, 'Não recebi nada.')] }

describe('verificador de citações (T064)', () => {
  it('texto igual (normalizado, parcial) é mantido', () => {
    const r = verifyAudioCitations('Conforme o áudio, [00:03:12] "eu paguei tudo em marco" — prova do pagamento.', [AUDIO_A])
    expect(r.text).toBe('Conforme o áudio, [00:03:12] "eu paguei tudo em marco" — prova do pagamento.')
    expect(r.citations).toEqual([{ audio_id: 'a1', original_name: 'ligacao.mp3', label: '00:03:12', text: 'eu paguei tudo em marco', corrected: false }])
    expect(r.warnings).toEqual([])
  })

  it('texto divergente é trocado pelo texto exato do trecho (corrected)', () => {
    const r = verifyAudioCitations('Aos [03:12] o cliente disse: “paguei tudo em abril”.', [AUDIO_A])
    expect(r.text).toBe('Aos [03:12] o cliente disse: “Eu paguei tudo em março, pode conferir.”.')
    expect(r.citations[0]).toMatchObject({ label: '00:03:12', text: 'Eu paguei tudo em março, pode conferir.', corrected: true })
  })

  it('minutagem inexistente: a minutagem sai e fica um aviso', () => {
    const r = verifyAudioCitations('Em [00:09:30] "confesso a dívida".', [AUDIO_A])
    expect(r.text).toBe('Em "confesso a dívida".')
    expect(r.citations).toEqual([])
    expect(r.warnings[0]).toContain('00:09:30')
  })

  it('várias citações e vários áudios na conversa', () => {
    const r = verifyAudioCitations('[00:03:20] "Vou dar baixa amanhã." e [00:01:00] Credor: "Não recebi nada."', [AUDIO_A, AUDIO_B])
    expect(r.citations.map((c) => [c.audio_id, c.label, c.corrected])).toEqual([
      ['a1', '00:03:20', false],
      ['b1', '00:01:00', false],
    ])
  })

  it('texto sem citações fica inalterado; sem áudios também', () => {
    const texto = 'Resposta comum citando o art. 320 [1] e "aspas soltas".'
    expect(verifyAudioCitations(texto, [AUDIO_A])).toEqual({ text: texto, citations: [], warnings: [] })
    expect(verifyAudioCitations('[00:03:12] "x"', []).text).toBe('[00:03:12] "x"')
  })
})

describe('integração com o chat documental e a peça (T065)', () => {
  const docsAsk = vi.spyOn(RagClient, 'documentsAsk')
  let dono: string

  beforeAll(async () => {
    await sequelize.sync({ force: true })
    dono = await criarDono()
    await LlmConfig.create({
      provider: 'gemini', ia: 'gemini', ia_model: 'gemini-test', api_key: 'k', nome: 'Padrão', ativo: true, padrao: true,
      max_tokens: 1000, temperatura: 0.2, limite_custo: 10,
    } as any)
  })
  afterAll(async () => {
    await sequelize.close()
  })
  beforeEach(() => {
    docsAsk.mockReset()
  })

  async function conversaComDocumento(comAudio: boolean) {
    const conversa = await criarConversa(dono)
    const contrato = await Documents.create({
      user_id: dono, original_name: 'contrato.pdf', storage_path: 'x', file_type: 'application/pdf', file_size: 1, status: 'completo',
      progress: 100, rag_document_id: `rag-contrato-${conversa}`,
    } as any)
    await ConversationDocuments.create({ conversation_id: conversa, document_id: contrato.getDataValue('id') })
    if (!comAudio) return { conversa, audioId: null }
    const audio = await criarAudio({ owner_id: dono, conversation_id: conversa, status: 'revisado', original_name: 'ligacao.mp3', duration_ms: 600_000 })
    await criarTranscricao(audio.id, [{ start_ms: 192_000, text: 'Eu paguei tudo em março.' }])
    const t = await Documents.create({
      user_id: dono, original_name: 'Transcrição.txt', storage_path: 'y', file_type: 'text/plain', file_size: 1, status: 'completo',
      progress: 100, rag_document_id: `rag-audio-${audio.id}`, audio_evidence_id: audio.id,
    } as any)
    await ConversationDocuments.create({ conversation_id: conversa, document_id: t.getDataValue('id') })
    await audio.update({ rag_document_local_id: t.getDataValue('id') })
    return { conversa, audioId: audio.id }
  }

  const perguntar = (conversa: string, question: string) =>
    DocumentService.askDocumento({ question, conversation_id: conversa } as any, dono, { idempotencyKey: `chave-teste-${Math.random().toString(36).slice(2, 14)}` } as any)

  it('com áudio revisado: instrução de citação só no corpo do RAG, resposta corrigida e audio_citations gravadas', async () => {
    const { conversa, audioId } = await conversaComDocumento(true)
    docsAsk.mockResolvedValue({ answer: 'O cliente afirmou, aos [00:03:12] "paguei em abril", que quitou a dívida.' })
    const r = await perguntar(conversa, 'O cliente pagou?')
    const corpo = docsAsk.mock.calls[0]![0]
    expect(String(corpo['question'])).toBe(`O cliente pagou?\n\n${AUDIO_CITATION_INSTRUCTION}`)
    expect(r.answer).toBe('O cliente afirmou, aos [00:03:12] "Eu paguei tudo em março.", que quitou a dívida.')
    expect(r.audio_citations).toEqual([{ audio_id: audioId, original_name: 'ligacao.mp3', label: '00:03:12', text: 'Eu paguei tudo em março.', corrected: true }])

    const pergunta = await Messages.findOne({ where: { conversations_id: conversa, role: 'user' } })
    expect(pergunta!.get('content')).toBe('O cliente pagou?')
    const resposta = await Messages.findByPk(r.message_id!)
    expect((resposta!.get('metadata') as any).audio_citations).toHaveLength(1)
  })

  it('sem áudio: pergunta e resposta seguem iguais, sem audio_citations', async () => {
    const { conversa } = await conversaComDocumento(false)
    docsAsk.mockResolvedValue({ answer: 'Resposta [00:03:12] "qualquer".' })
    const r = await perguntar(conversa, 'Qual o prazo?')
    expect(docsAsk.mock.calls[0]![0]['question']).toBe('Qual o prazo?')
    expect(r.answer).toBe('Resposta [00:03:12] "qualquer".')
    expect(r.audio_citations).toBeUndefined()
  })

  it('a peça gerada de uma resposta que cita o áudio ganha "Documento anexo: Degravação do áudio …"', async () => {
    const { conversa, audioId } = await conversaComDocumento(true)
    await Messages.create({ conversations_id: conversa, role: 'user', content: 'Redija a petição', created_at: new Date(Date.now() - 2000) } as any)
    const m = await Messages.create({
      conversations_id: conversa,
      role: 'assistant',
      content: '# PETIÇÃO\n\nConforme [00:03:12] "Eu paguei tudo em março.", houve pagamento.',
      metadata: { audio_citations: [{ audio_id: audioId, original_name: 'ligacao.mp3', label: '00:03:12', text: 'x', corrected: false }] },
    } as any)
    const r = await GeneratedDocumentService.generate(dono, { conversation_id: conversa, message_id: m.get('id') as string, template_id: null } as any)
    const docx = inspectDocx(minioStore.get(`users/${dono}/generated/${r.document.id}.docx`)!.buffer)
    expect(docx.text).toContain('Documento anexo: Degravação do áudio "ligacao.mp3".')
  })

  it('anexosDeAudio: um por áudio citado, sem repetir', () => {
    const t = anexosDeAudio({
      metadata: {
        audio_citations: [
          { audio_id: 'a', original_name: 'um.mp3' },
          { audio_id: 'a', original_name: 'um.mp3' },
          { audio_id: 'b', original_name: 'dois.ogg' },
        ],
      },
    })
    expect(t).toBe('\n\nDocumento anexo: Degravação do áudio "um.mp3".\n\nDocumento anexo: Degravação do áudio "dois.ogg".')
    expect(anexosDeAudio({ metadata: {} })).toBe('')
  })
})
