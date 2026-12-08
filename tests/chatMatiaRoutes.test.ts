/**
 * Fluxo de Word no chat (spec 001, contracts/api.md §6): pedido só do arquivo sem chamar o RAG,
 * precedência Word > PDF, tipo de peça salvo, oferta com o id da mensagem e "não perguntar novamente".
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { axiosPost } = vi.hoisted(() => ({ axiosPost: vi.fn() }))
vi.mock('axios', () => ({ default: { post: axiosPost }, post: axiosPost }))
vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import { minioStore } from './helpers/minioMock.js'
import chatMatiaRoutes from '../src/routes/chatMatiaRoutes.js'
import LlmConfig from '../src/models/LlmConfig.js'
import Messages from '../src/models/messages.js'
import Profile from '../src/models/profile.js'
import Conversation from '../src/models/conversation.js'
import GeneratedDocument from '../src/models/GeneratedDocument.js'

const PECA = ['# CONTESTAÇÃO', '', 'EXCELENTÍSSIMO SENHOR DOUTOR JUIZ', '', 'Processo nº 0001234-56.2024.8.26.0100', '', 'Defesa...'].join('\n')

function respostaRag(answer: string) {
  return { data: { answer, sources: [], metadata: { interaction_id: 7 }, usage: { llm: { total_tokens: 10 } }, cost: { total: { brl: 0.01 } } } }
}


/** Chave de idempotência nova por pergunta (spec 003) */
let seqChave = 0
const novaChave = () => `chave-chat-teste-${String(++seqChave).padStart(6, '0')}`

describe('POST /api/matia/ask — Word no chat', () => {
  let app: FastifyInstance
  let a: Actors

  beforeAll(async () => {
    await sequelize.sync({ force: true })
    app = await buildTestApp(chatMatiaRoutes, '/api')
    a = await createActors(app)
    await LlmConfig.create({
      provider: 'gemini',
      ia: 'gemini',
      ia_model: 'gemini-test',
      api_key: 'k',
      nome: 'Padrão',
      ativo: true,
      padrao: true,
      max_tokens: 1000,
      temperatura: 0.2,
      limite_custo: 10,
    } as any)
  })

  beforeEach(() => {
    axiosPost.mockReset()
    delete process.env['MATIA_RAG_SEND_DOCUMENT_TYPE']
  })

  afterAll(async () => {
    await app.close()
    await sequelize.close()
  })

  const ask = (question: string, conversation_id?: string, actor = 'userA' as 'userA' | 'userB') =>
    app.inject({ method: 'POST', url: '/api/matia/ask', headers: { ...a[actor].auth, 'idempotency-key': novaChave() }, payload: { question, conversation_id } })

  it('pergunta comum: salva o tipo de peça da resposta e devolve message_id, sem oferta', async () => {
    axiosPost.mockResolvedValueOnce(respostaRag(PECA))
    const res = await ask('Gere uma contestação para o processo 0001234-56.2024.8.26.0100')
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body).toMatchObject({ legal_doc_type: 'contestacao', document_offer: null, pdf_url: null })
    const msg = await Messages.findByPk(body.message_id)
    expect((msg!.get('metadata') as any).legal_doc_type).toBe('contestacao')
    // document_type não vai ao RAG com a flag desligada
    expect(axiosPost.mock.calls[0]![1]).not.toHaveProperty('document_type')
  })

  it('com MATIA_RAG_SEND_DOCUMENT_TYPE=true envia o tipo pedido ao RAG', async () => {
    process.env['MATIA_RAG_SEND_DOCUMENT_TYPE'] = 'true'
    axiosPost.mockResolvedValueOnce(respostaRag(PECA))
    await ask('Elabore uma contestação de cobrança')
    expect(axiosPost.mock.calls[0]![1]).toMatchObject({ document_type: 'contestacao' })
  })

  it('dica do atalho (document_type) tem precedência sobre o detector; inválida é ignorada', async () => {
    process.env['MATIA_RAG_SEND_DOCUMENT_TYPE'] = 'true'
    const perguntar = (payload: object) => app.inject({ method: 'POST', url: '/api/matia/ask', headers: { ...a.userA.auth, 'idempotency-key': novaChave() }, payload })

    axiosPost.mockResolvedValueOnce(respostaRag('Resposta curta.'))
    expect((await perguntar({ question: 'Prepare a peça com os dados abaixo: ...', document_type: 'recurso' })).statusCode).toBe(200)
    expect(axiosPost.mock.calls.at(-1)![1]).toMatchObject({ document_type: 'recurso' })

    axiosPost.mockResolvedValueOnce(respostaRag('Resposta curta.'))
    await perguntar({ question: 'Elabore uma contestação de cobrança', document_type: 'invalido' })
    expect(axiosPost.mock.calls.at(-1)![1]).toMatchObject({ document_type: 'contestacao' })
  })

  it('pergunta comum envia document_type null (flag ligada); flag desligada ignora a dica', async () => {
    process.env['MATIA_RAG_SEND_DOCUMENT_TYPE'] = 'true'
    axiosPost.mockResolvedValueOnce(respostaRag('O prazo é de 15 dias.'))
    await ask('Qual o prazo da contestação?')
    expect(axiosPost.mock.calls.at(-1)![1]).toMatchObject({ document_type: null })

    delete process.env['MATIA_RAG_SEND_DOCUMENT_TYPE']
    axiosPost.mockResolvedValueOnce(respostaRag('Resposta curta.'))
    await app.inject({ method: 'POST', url: '/api/matia/ask', headers: { ...a.userA.auth, 'idempotency-key': novaChave() }, payload: { question: 'x', document_type: 'recurso' } })
    expect(axiosPost.mock.calls.at(-1)![1]).not.toHaveProperty('document_type')
  })

  it('pedido só de Word: não chama o RAG e oferece a última peça da conversa', async () => {
    axiosPost.mockResolvedValueOnce(respostaRag(PECA))
    const primeira = (await ask('Gere uma contestação para o processo 0001234-56.2024.8.26.0100')).json()
    axiosPost.mockReset()

    const res = await ask('agora gera em word', primeira.conversation_id)
    expect(res.statusCode).toBe(200)
    expect(axiosPost).not.toHaveBeenCalled()
    const body = res.json()
    expect(body.document_offer).toEqual({ requested: true, source_message_id: primeira.message_id })
    expect(body.conversation_id).toBe(primeira.conversation_id)
    const msg = await Messages.findByPk(body.message_id)
    expect((msg!.get('metadata') as any).kind).toBe('docx_offer')
    expect(body.kind).toBe('docx_offer')
    expect(body.interaction_id).toBeNull()
  })

  it('pedido só de Word numa conversa nova: oferta sem origem', async () => {
    const res = await ask('me manda em docx')
    expect(axiosPost).not.toHaveBeenCalled()
    expect(res.json().document_offer).toEqual({ requested: true, source_message_id: null })
  })

  it('peça pedida em Word: Word tem precedência sobre PDF e a oferta aponta para a resposta', async () => {
    axiosPost.mockResolvedValueOnce(respostaRag(PECA))
    const res = await ask('Gere uma contestação em word e pdf para o processo 0001234-56.2024.8.26.0100')
    const body = res.json()
    expect(axiosPost).toHaveBeenCalledTimes(1)
    expect(body.pdf_url).toBeNull()
    expect(body.document_offer).toEqual({ requested: true, source_message_id: body.message_id })
  })

  it('"não perguntar novamente": gera o Word direto pelo caminho único', async () => {
    await Profile.update({ docx_skip_confirmation: true }, { where: { id: a.userB.id } })
    axiosPost.mockResolvedValueOnce(respostaRag(PECA))
    const res = await ask('Gere uma contestação em word para o processo 0001234-56.2024.8.26.0100', undefined, 'userB')
    const offer = res.json().document_offer
    expect(offer.document).toMatchObject({ legal_doc_type: 'contestacao', template_name_snapshot: 'Modelo MATIA' })
    expect(offer.download_url).toBeTruthy()
    expect(minioStore.has(`users/${a.userB.id}/generated/${offer.document.id}.docx`)).toBe(true)
    expect(await GeneratedDocument.count({ where: { owner_id: a.userB.id } })).toBe(1)
  })

  it('conversa de outro usuário → 404, sem salvar nada nela', async () => {
    const conversaB = await Conversation.findOne({ where: { user_id: a.userB.id } })
    const antes = await Messages.count({ where: { conversations_id: conversaB!.get('id') } })
    const res = await ask('qual o prazo?', conversaB!.get('id') as string)
    expect(res.statusCode).toBe(404)
    expect(axiosPost).not.toHaveBeenCalled()
    expect(await Messages.count({ where: { conversations_id: conversaB!.get('id') } })).toBe(antes)
  })

  it('RAG recusa com 422 e explicação → 422 RAG_REQUEST_REJECTED com a mensagem do RAG', async () => {
    axiosPost.mockRejectedValueOnce(Object.assign(new Error('422'), { response: { status: 422, data: { detail: 'Peças processuais ainda não são suportados.' } } }))
    const res = await ask('Elabore uma contestação')
    expect(res.statusCode).toBe(422)
    expect(res.json().error).toMatchObject({ code: 'RAG_REQUEST_REJECTED', message: 'Peças processuais ainda não são suportados.' })
    expect(res.json().error.details.operation).toMatchObject({ status: 'failed' })
  })

  it('empresa suspensa → 403 COMPANY_SUSPENDED', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/matia/ask', headers: { ...a.suspended.auth, 'idempotency-key': novaChave() }, payload: { question: 'oi' } })
    expect(res.statusCode).toBe(403)
    expect(res.json().error?.code ?? res.json().code).toBe('COMPANY_SUSPENDED')
  })
})
