/**
 * Spec 003 — US2 (FR-007 a FR-011, research R3): cada falha do RAG vira um erro claro, com o
 * estado certo da operação, e nenhum reenvio automático. Reenvio pelo usuário usa a mesma chave
 * e o MESMO corpo congelado.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { axiosPost } = vi.hoisted(() => ({ axiosPost: vi.fn() }))
vi.mock('axios', () => ({ default: { post: axiosPost }, post: axiosPost }))
vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import chatMatiaRoutes from '../src/routes/chatMatiaRoutes.js'
import conversationsRoutes from '../src/routes/conversationRoutes.js'
import LlmConfig from '../src/models/LlmConfig.js'
import Profile from '../src/models/profile.js'
import RagOperation from '../src/models/RagOperation.js'

let app: FastifyInstance
let a: Actors
let seq = 0
const novaChave = () => `chave-falha-${String(++seq).padStart(8, '0')}`

const ok = (answer = 'Resposta.') => ({
    data: { answer, sources: [], metadata: { interaction_id: `int-${seq}`, cost: { total: { usd: 0.01, brl: 0.05, pricing_status: 'priced' } } } },
})
const httpErr = (status: number, detail?: unknown, headers: Record<string, string> = {}) =>
    Object.assign(new Error(`HTTP ${status}`), { response: { status, data: detail === undefined ? {} : { detail }, headers } })
const netErr = (code: string) => Object.assign(new Error(code), { code })

const perguntar = (chave: string, question = 'Qual o prazo?') =>
    app.inject({ method: 'POST', url: '/api/matia/ask', headers: { ...a.userA.auth, 'idempotency-key': chave }, payload: { question } })
const operacao = (chave: string) => RagOperation.findOne({ where: { idempotency_key: chave } })
const consultas = async () => Number((await Profile.findByPk(a.userA.id))!.get('total_consultas') ?? 0)

beforeAll(async () => {
    await sequelize.sync({ force: true })
    app = await buildTestApp(async (f) => {
        await f.register(chatMatiaRoutes)
        await f.register(conversationsRoutes, { prefix: '/conversations' })
    }, '/api')
    a = await createActors(app)
    await LlmConfig.create({
        provider: 'gemini', ia: 'gemini', ia_model: 'gemini-test', api_key: 'k', nome: 'Padrão',
        ativo: true, padrao: true, max_tokens: 1000, temperatura: 0.2, limite_custo: 10,
    } as any)
})
afterAll(async () => { await app.close(); await sequelize.close() })
beforeEach(() => axiosPost.mockReset())

// [falha do RAG, HTTP para o navegador, code, estado da operação]
const tabela: Array<[string, unknown, number, string, string]> = [
    ['400', httpErr(400, 'Pergunta inválida.'), 422, 'RAG_REQUEST_REJECTED', 'failed'],
    ['422', httpErr(422, 'Peças processuais ainda não são suportadas.'), 422, 'RAG_REQUEST_REJECTED', 'failed'],
    ['401', httpErr(401, 'invalid key'), 502, 'RAG_CONFIGURATION_ERROR', 'failed'],
    ['403', httpErr(403, 'identity mismatch'), 502, 'RAG_CONFIGURATION_ERROR', 'failed'],
    ['402', httpErr(402), 503, 'PROVIDER_CREDIT_UNAVAILABLE', 'retryable'],
    ['404', httpErr(404, 'model not found'), 502, 'RAG_MODEL_UNAVAILABLE', 'failed'],
    ['409', httpErr(409, 'in progress'), 409, 'OPERATION_IN_PROGRESS', 'uncertain'],
    ['413', httpErr(413, 'Orçamento excedido.'), 413, 'RAG_BUDGET_EXCEEDED', 'failed'],
    ['429', httpErr(429, 'slow down', { 'retry-after': '30' }), 429, 'RAG_RATE_LIMITED', 'retryable'],
    ['500', httpErr(500, 'boom'), 504, 'OPERATION_UNCERTAIN', 'uncertain'],
    ['502', httpErr(502), 504, 'OPERATION_UNCERTAIN', 'uncertain'],
    ['503', httpErr(503, 'down'), 503, 'RAG_UNAVAILABLE', 'retryable'],
    ['504', httpErr(504), 504, 'OPERATION_UNCERTAIN', 'uncertain'],
    ['timeout', netErr('ECONNABORTED'), 504, 'OPERATION_UNCERTAIN', 'uncertain'],
    ['conexão interrompida', netErr('ECONNRESET'), 504, 'OPERATION_UNCERTAIN', 'uncertain'],
    ['RAG fora do ar', netErr('ECONNREFUSED'), 503, 'RAG_UNAVAILABLE', 'retryable'],
]

describe.each(tabela)('RAG responde %s', (_nome, falha, http, code, estado) => {
    it(`→ ${http} ${code}, operação ${estado}, 1 chamada, sem consumo`, async () => {
        const chave = novaChave()
        const antes = await consultas()
        axiosPost.mockRejectedValueOnce(falha)

        const res = await perguntar(chave)
        expect(res.statusCode).toBe(http)
        const erro = res.json().error
        expect(erro.code).toBe(code)
        expect(erro.details.operation).toMatchObject({ status: estado })
        // conversa nova já criada: a tela passa a usá-la
        expect(erro.details.operation.conversation_id).toBe((await operacao(chave))!.conversation_id)
        expect(axiosPost).toHaveBeenCalledTimes(1)
        expect(await consultas()).toBe(antes)

        const op = await operacao(chave)
        expect(op!.status).toBe(estado)
        expect(op!.error_code).toBe(code)
        expect(op!.attempts).toBe(1)
        // nada do provedor vaza para o usuário
        expect(res.body).not.toMatch(/invalid key|identity mismatch|model not found|boom/)
    })
})

describe('Reenvio pelo usuário (mesma chave)', () => {
    it('429 com Retry-After: devolve o cabeçalho e details.retry_after_seconds', async () => {
        axiosPost.mockRejectedValueOnce(httpErr(429, 'x', { 'retry-after': '30' }))
        const res = await perguntar(novaChave())
        expect(res.headers['retry-after']).toBe('30')
        expect(res.json().error.details.retry_after_seconds).toBe(30)
    })

    it('timeout → "verificar novamente" reenvia o MESMO corpo com a mesma chave e conclui', async () => {
        const chave = novaChave()
        axiosPost.mockRejectedValueOnce(netErr('ECONNABORTED'))
        expect((await perguntar(chave)).statusCode).toBe(504)

        axiosPost.mockResolvedValueOnce(ok('Prazo de 15 dias.'))
        const res = await perguntar(chave)
        expect(res.statusCode).toBe(200)
        expect(res.json().answer).toBe('Prazo de 15 dias.')

        expect(axiosPost).toHaveBeenCalledTimes(2)
        const [, corpo1, cfg1] = axiosPost.mock.calls[0]!
        const [, corpo2, cfg2] = axiosPost.mock.calls[1]!
        expect(corpo2).toEqual(corpo1)
        expect(cfg2.headers['Idempotency-Key']).toBe(chave)
        expect(cfg1.headers['Idempotency-Key']).toBe(chave)

        const op = await operacao(chave)
        expect(op!.status).toBe('completed')
        expect(op!.attempts).toBe(2)
    })

    it('operação failed reenviada devolve o erro gravado, sem chamar o RAG', async () => {
        const chave = novaChave()
        axiosPost.mockRejectedValueOnce(httpErr(422, 'Peças processuais ainda não são suportadas.'))
        await perguntar(chave)

        const res = await perguntar(chave)
        expect(res.statusCode).toBe(422)
        expect(res.json().error).toMatchObject({ code: 'RAG_REQUEST_REJECTED', message: 'Peças processuais ainda não são suportadas.' })
        expect(axiosPost).toHaveBeenCalledTimes(1)
    })

    it('operação retryable reenviada chama o RAG de novo', async () => {
        const chave = novaChave()
        axiosPost.mockRejectedValueOnce(httpErr(503))
        await perguntar(chave)
        axiosPost.mockResolvedValueOnce(ok())
        expect((await perguntar(chave)).statusCode).toBe(200)
        expect(axiosPost).toHaveBeenCalledTimes(2)
    })

    it('processing vencida (processo caiu no meio) é retomada com o mesmo corpo', async () => {
        const chave = novaChave()
        let liberar!: (v: unknown) => void
        axiosPost.mockImplementationOnce(() => new Promise((r) => { liberar = r }))
        const pendente = perguntar(chave)
        await vi.waitFor(() => expect(axiosPost).toHaveBeenCalledTimes(1))

        // ainda no prazo: em andamento
        expect((await perguntar(chave)).json().error.code).toBe('OPERATION_IN_PROGRESS')

        const op = await operacao(chave)
        await sequelize.query('UPDATE rag_operations SET updated_at = :d WHERE id = :id', {
            replacements: { d: new Date(Date.now() - 24 * 3600_000), id: op!.id },
        })
        axiosPost.mockResolvedValueOnce(ok('Retomada.'))
        const res = await perguntar(chave)
        expect(res.statusCode).toBe(200)
        expect(res.json().answer).toBe('Retomada.')
        expect(axiosPost.mock.calls[1]![1]).toEqual(axiosPost.mock.calls[0]![1])

        // a resposta atrasada da primeira chamada não grava outra mensagem nem conta de novo
        const antes = await consultas()
        liberar(ok('Atrasada.'))
        const primeira = await pendente
        expect(primeira.statusCode).toBe(200)
        expect(primeira.json().answer).toBe('Retomada.')
        expect(await consultas()).toBe(antes)
    })
})

describe('Histórico com o estado da operação (A.5)', () => {
    it('a pergunta incerta volta com operation (status, chave) para o dono; mensagens sem operação seguem normais', async () => {
        const chave = novaChave()
        axiosPost.mockRejectedValueOnce(netErr('ECONNABORTED'))
        const res = await perguntar(chave, 'Pergunta incerta')
        const conversa = res.json().error.details.operation && (await operacao(chave))!.conversation_id

        const hist = await app.inject({ method: 'GET', url: `/api/conversations/${conversa}/messages`, headers: a.userA.auth })
        expect(hist.statusCode).toBe(200)
        const msgs = (hist.json().data ?? hist.json()).messages as any[]
        const pergunta = msgs.find((m) => m.role === 'user')
        expect(pergunta.operation).toMatchObject({ idempotency_key: chave, status: 'uncertain', error_code: 'OPERATION_UNCERTAIN', kind: 'ask' })
        // pedido original guardado: conversa nova (null), para o reenvio bater com a 1ª tentativa
        expect(pergunta.metadata.request).toEqual({ conversation_id: null, response_style: null, document_type: null })

        // depois de verificar, o estado vira completed e a resposta aparece
        axiosPost.mockResolvedValueOnce(ok('Verificada.'))
        await perguntar(chave, 'Pergunta incerta')
        const depois = ((await app.inject({ method: 'GET', url: `/api/conversations/${conversa}/messages`, headers: a.userA.auth })).json())
        const lista = (depois.data ?? depois).messages as any[]
        expect(lista.find((m) => m.role === 'user').operation.status).toBe('completed')
        expect(lista.find((m) => m.role === 'assistant')).toBeTruthy()
        expect(lista.find((m) => m.role === 'assistant').operation).toBeUndefined()

        // outro usuário não vê
        const alheio = await app.inject({ method: 'GET', url: `/api/conversations/${conversa}/messages`, headers: a.userB.auth })
        expect(alheio.statusCode).toBe(404)
        expect(alheio.body).not.toContain(chave)
    })
})
