/** Spec 007, T061 — análise jurídica do áudio (research R7), com o RAG mockado. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import { BASE, aceitarTermo, buildAudioApp, enviar, novaConversa } from './helpers/audioApp.js'
import { criarTranscricao } from './helpers/audioFixtures.js'
import { wav } from './helpers/audioFiles.js'
import AudioAnalysis from '../src/models/AudioAnalysis.js'
import AudioEvidence from '../src/models/AudioEvidence.js'
import AudioEvidenceEvent from '../src/models/AudioEvidenceEvent.js'
import AudioJob from '../src/models/AudioJob.js'
import Documents from '../src/models/documents.js'
import LlmConfig from '../src/models/LlmConfig.js'
import { RagClient } from '../src/services/rag/RagClient.js'
import { RagCallError } from '../src/services/rag/ragErrors.js'
import { AudioWorker } from '../src/services/audio/AudioWorker.js'
import {
  ANALYSIS_DISCLAIMER,
  AudioAnalysisJob,
  INSUFFICIENT_BASIS_TEXT,
  RECORDING_LAWFULNESS_POINT,
  legalQuestion,
  parseFacts,
} from '../src/services/audio/AudioAnalysisService.js'

let app: FastifyInstance
let atores: Actors
let seed = 1
const docsAsk = vi.spyOn(RagClient, 'documentsAsk')
const ask = vi.spyOn(RagClient, 'ask')

const RESPOSTA_FATOS = [
  '**RESUMO:**',
  'O cliente afirma ter pago a dívida em março e o credor promete dar baixa.',
  '**FATOS:**',
  '- [00:02:10] O cliente afirma ter pago tudo em março.',
  '- [00:09:59] O credor admite ter recebido o pagamento.',
  '- Fato sem minutagem.',
].join('\n')

const RESPOSTA_JURIDICA = [
  'FUNDAMENTAÇÃO LEGAL:',
  'Art. 320 do Código Civil: a quitação deve designar o valor e a espécie da dívida.',
  'PONTOS DE ATENÇÃO:',
  '1. A gravação foi feita por um dos interlocutores: verificar a licitude.',
  '2. Não há menção ao valor exato.',
  'PRÓXIMOS PASSOS:',
  '- Juntar a degravação e o comprovante de pagamento.',
].join('\n')

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildAudioApp()
  atores = await createActors(app)
  await aceitarTermo(atores.userA.id)
  await LlmConfig.create({
    provider: 'gemini', ia: 'gemini', ia_model: 'gemini-test', api_key: 'chave-ia', nome: 'Padrão', ativo: true, padrao: true,
    max_tokens: 1000, temperatura: 0.2, limite_custo: 10,
  } as any)
})
afterAll(async () => {
  await app.close()
  await sequelize.close()
})
beforeEach(async () => {
  // jobs que ficaram na fila de outro teste não podem rodar neste
  await AudioJob.update({ status: 'cancelled' }, { where: { status: 'queued' } })
  docsAsk.mockReset()
  ask.mockReset()
  docsAsk.mockResolvedValue({ answer: RESPOSTA_FATOS, usage: { total_tokens: 100 }, cost: { total: { usd: 0.01, brl: 0.05 } } })
  ask.mockResolvedValue({ answer: RESPOSTA_JURIDICA, usage: { total_tokens: 200 }, cost: { total: { usd: 0.02, brl: 0.1 } } })
  AudioWorker.resetForTests()
  AudioWorker.register('analysis', AudioAnalysisJob)
})

/** Áudio revisado de 5 min, já indexado no RAG. */
async function audioRevisado(indexado = true) {
  const conversa = await novaConversa(atores.userA.id, atores.userA.companyId)
  const r = await enviar(app, atores.userA.auth, conversa, { buffer: wav(1, 8000, seed++) })
  const id = r.json().data.id as string
  await criarTranscricao(id, [
    { start_ms: 0, end_ms: 120_000, speaker_key: 'S1', text: 'Alô?' },
    { start_ms: 129_000, speaker_key: 'S2', text: 'Eu paguei tudo em março.' },
    { start_ms: 200_000, end_ms: 210_000, speaker_key: 'S1', text: 'Vou dar baixa.' },
  ])
  let docId: string | null = null
  if (indexado) {
    const d = await Documents.create({
      user_id: atores.userA.id, original_name: 't.txt', storage_path: 'x', file_type: 'text/plain', file_size: 1, status: 'completo',
      progress: 100, rag_document_id: `rag-audio-${id}`, audio_evidence_id: id,
    } as any)
    docId = d.getDataValue('id')
  }
  await AudioEvidence.update({ status: 'revisado', duration_ms: 300_000, rag_document_local_id: docId }, { where: { id } })
  await AudioJob.update({ status: 'done' }, { where: { audio_id: id } })
  return id
}

const pedir = (id: string, payload: object = {}) => app.inject({ method: 'POST', url: `${BASE}/${id}/analyses`, headers: atores.userA.auth, payload })
const ler = async (id: string, analysisId: string) =>
  (await app.inject({ method: 'GET', url: `${BASE}/${id}/analyses/${analysisId}`, headers: atores.userA.auth })).json().data

describe('pedido de análise', () => {
  it('exige revisão concluída → 409 REVIEW_REQUIRED', async () => {
    const id = await audioRevisado()
    await AudioEvidence.update({ status: 'pronto_para_revisao' }, { where: { id } })
    const r = await pedir(id)
    expect(r.statusCode).toBe(409)
    expect(r.json().error.code).toBe('REVIEW_REQUIRED')
  })

  it('cria a análise gerando, enfileira o job e registra o evento (sem chamar o RAG na requisição)', async () => {
    const id = await audioRevisado()
    const r = await pedir(id, { objective: 'Provar o pagamento' })
    expect(r.statusCode).toBe(202)
    expect(r.json().data).toMatchObject({ status: 'gerando', objective: 'Provar o pagamento', based_on_revision: 1 })
    expect(await AudioJob.count({ where: { audio_id: id, kind: 'analysis', analysis_id: r.json().data.id, status: 'queued' } })).toBe(1)
    expect(await AudioEvidenceEvent.count({ where: { audio_id: id, event: 'analysis_requested' } })).toBe(1)
    expect(docsAsk).not.toHaveBeenCalled()
  })
})

describe('job de análise', () => {
  it('dois passos: documentsAsk só com o documento do áudio e o objetivo; ask sem histórico e ≤ 4.000', async () => {
    const id = await audioRevisado()
    await pedir(id, { objective: 'Provar o pagamento' })
    await AudioWorker.drain()

    expect(docsAsk).toHaveBeenCalledTimes(1)
    const [corpo1, ctx1, chave1] = docsAsk.mock.calls[0]!
    expect(corpo1['document_ids']).toEqual([`rag-audio-${id}`])
    expect(String(corpo1['question'])).toContain('Objetivo do advogado: Provar o pagamento')
    expect(ctx1).toMatchObject({ userId: atores.userA.id })
    expect(chave1).toBe('chave-ia')

    expect(ask).toHaveBeenCalledTimes(1)
    const corpo2 = ask.mock.calls[0]![0]
    expect(corpo2['chat_history']).toEqual([])
    expect(String(corpo2['question']).length).toBeLessThanOrEqual(4000)
    expect(String(corpo2['question'])).toContain('[00:02:10] O cliente afirma ter pago tudo em março.')
  })

  it('resultado: seções, minutagem confirmada (tolerância 2 s) ou não, aviso fixo e consumo', async () => {
    const id = await audioRevisado()
    const p = (await pedir(id)).json().data
    await AudioWorker.drain()
    const a = await ler(id, p.id)
    expect(a.status).toBe('pronta')
    expect(a.completed_at).toBeTruthy()
    expect(a.result.summary).toContain('pago a dívida em março')
    expect(a.result.facts).toEqual([
      { text: 'O cliente afirma ter pago tudo em março.', timestamp_ms: 130_000, timestamp_label: '00:02:10', confirmed: true },
      { text: 'O credor admite ter recebido o pagamento.', timestamp_ms: 599_000, timestamp_label: '00:09:59', confirmed: false },
      { text: 'Fato sem minutagem.', timestamp_ms: null, timestamp_label: null, confirmed: false },
    ])
    expect(a.result.legal_basis).toContain('Art. 320 do Código Civil')
    expect(a.result.legal_basis_insufficient).toBe(false)
    expect(a.result.attention_points).toEqual(['A gravação foi feita por um dos interlocutores: verificar a licitude.', 'Não há menção ao valor exato.'])
    expect(a.result.next_steps).toEqual(['Juntar a degravação e o comprovante de pagamento.'])
    expect(a.result.disclaimer).toBe(ANALYSIS_DISCLAIMER)
    expect(a.usage).toEqual({ facts: { total_tokens: 100 }, legal_basis: { total_tokens: 200 } })
    expect(a.cost.total.usd).toBeCloseTo(0.03)
  })

  it('"base insuficiente" → legal_basis_insufficient=true, sem normas; licitude acrescentada se faltar', async () => {
    ask.mockResolvedValue({
      answer: 'FUNDAMENTAÇÃO LEGAL:\nBASE INSUFICIENTE. Possivelmente o art. 999 da Lei X.\nPONTOS DE ATENÇÃO:\n- Conferir datas.\nPRÓXIMOS PASSOS:\n- Pesquisar.',
    })
    const id = await audioRevisado()
    const p = (await pedir(id)).json().data
    await AudioWorker.drain()
    const a = await ler(id, p.id)
    expect(a.result.legal_basis_insufficient).toBe(true)
    expect(a.result.legal_basis).toBe(INSUFFICIENT_BASIS_TEXT)
    expect(JSON.stringify(a.result)).not.toContain('art. 999')
    expect(a.result.attention_points).toEqual(['Conferir datas.', RECORDING_LAWFULNESS_POINT])
    expect(a.result.disclaimer).toBe(ANALYSIS_DISCLAIMER)
  })

  it('transcrição ainda não indexada → o job espera (volta à fila) e a análise continua gerando', async () => {
    const id = await audioRevisado(false)
    const p = (await pedir(id)).json().data
    await AudioWorker.drain()
    expect(docsAsk).not.toHaveBeenCalled()
    expect((await AudioJob.findOne({ where: { analysis_id: p.id } }))!.status).toBe('queued')
    expect((await AudioAnalysis.findByPk(p.id))!.status).toBe('gerando')
  })

  it('falha definitiva do RAG → falhou com mensagem', async () => {
    docsAsk.mockRejectedValue(new RagCallError({ message: 'O pedido foi recusado pelo motor de IA.', statusCode: 400 } as any, 'failed' as any, 400))
    const id = await audioRevisado()
    const p = (await pedir(id)).json().data
    await AudioWorker.drain()
    const a = await ler(id, p.id)
    expect(a.status).toBe('falhou')
    expect(a.failure_message).toContain('recusado')
  })
})

describe('várias análises e exclusão', () => {
  it('várias análises por áudio; a lista mostra todas; DELETE remove uma', async () => {
    const id = await audioRevisado()
    const a1 = (await pedir(id, { objective: 'Pagamento' })).json().data
    const a2 = (await pedir(id, { objective: 'Ameaça' })).json().data
    const lista = (await app.inject({ method: 'GET', url: `${BASE}/${id}/analyses`, headers: atores.userA.auth })).json().data
    expect(lista.map((a: any) => a.id).sort()).toEqual([a1.id, a2.id].sort())
    const d = await app.inject({ method: 'DELETE', url: `${BASE}/${id}/analyses/${a1.id}`, headers: atores.userA.auth })
    expect(d.statusCode).toBe(204)
    expect(await AudioAnalysis.count({ where: { id: a1.id } })).toBe(0)
    expect(await AudioJob.count({ where: { analysis_id: a1.id } })).toBe(0)
    const detalhe = (await app.inject({ method: 'GET', url: `${BASE}/${id}`, headers: atores.userA.auth })).json().data
    expect(detalhe.analyses.map((a: any) => a.id)).toEqual([a2.id])
  })

  it('análise de outro áudio do mesmo dono → 404', async () => {
    const id1 = await audioRevisado()
    const id2 = await audioRevisado()
    const a = (await pedir(id1)).json().data
    const r = await app.inject({ method: 'GET', url: `${BASE}/${id2}/analyses/${a.id}`, headers: atores.userA.auth })
    expect(r.statusCode).toBe(404)
  })
})

describe('textos e leitura (funções puras)', () => {
  it('parseFacts aceita minutagem com ou sem colchetes e mm:ss', () => {
    const r = parseFacts('RESUMO: curto\nFATOS:\n1. 02:10 - fato A\n* [1:02:03] fato B')
    expect(r.summary).toBe('curto')
    expect(r.facts.map((f) => [f.label, f.text])).toEqual([
      ['00:02:10', 'fato A'],
      ['01:02:03', 'fato B'],
    ])
  })

  it('legalQuestion corta fatos para caber em 4.000 caracteres', () => {
    const fatos = Array.from({ length: 200 }, (_, i) => ({ text: `fato número ${i} `.repeat(5), timestamp_ms: i * 1000, timestamp_label: '00:00:01', confirmed: true }))
    const q = legalQuestion('obj', 'resumo', fatos)
    expect(q.length).toBeLessThanOrEqual(4000)
    expect(q).toContain('FUNDAMENTAÇÃO LEGAL:')
    expect(q).toContain('fato número 0')
  })
})
