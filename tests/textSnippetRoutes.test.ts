import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import textSnippetRoutes from '../src/routes/textSnippetRoutes.js'
import TextSnippet from '../src/models/TextSnippet.js'
import { PLATFORM_SNIPPETS } from '../migrations/20261127100500-seed-platform-text-snippets.js'

type Quem = 'userA' | 'userB' | 'suspended' | 'superAdmin'

describe('Rotas /api/text-snippets', () => {
  let app: FastifyInstance
  let a: Actors
  const url = '/api/text-snippets'
  let plataformaId = ''

  beforeAll(async () => {
    await sequelize.sync({ force: true })
    app = await buildTestApp(textSnippetRoutes, url)
    a = await createActors(app)
    const p = await TextSnippet.create({
      owner_id: null,
      kind: 'shortcut',
      slug: 'atalho-contestacao',
      category: 'Peças',
      title: 'Gerar contestação',
      content: 'Elabore uma contestação…',
      legal_doc_type: 'contestacao',
    })
    plataformaId = p.id
  })

  afterAll(async () => {
    await app.close()
    await sequelize.close()
  })

  const req = (quem: Quem, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path = '', payload?: object) =>
    app.inject({ method, url: `${url}${path}`, headers: a[quem].auth, ...(payload ? { payload } : {}) })
  const listar = async (quem: Quem = 'userA', query = '') => (await req(quem, 'GET', query)).json().data as any[]
  const TEXTO = { kind: 'snippet', category: 'Qualificações', title: 'Qualificação – Estado de MT', content: 'ESTADO DE MATO GROSSO, pessoa jurídica de direito público…' }

  let meuId = ''

  it('cria texto pessoal (201) e lista junto com os da plataforma, com is_platform', async () => {
    const r = await req('userA', 'POST', '', TEXTO)
    expect(r.statusCode).toBe(201)
    meuId = r.json().data.id
    expect(r.json().data).toMatchObject({ ...TEXTO, is_platform: false, legal_doc_type: null })
    const lista = await listar()
    expect(lista.map((s) => [s.title, s.is_platform])).toEqual(
      expect.arrayContaining([
        ['Qualificação – Estado de MT', false],
        ['Gerar contestação', true],
      ])
    )
  })

  it('filtros: kind, category, q (título ou conteúdo) e scope', async () => {
    expect((await listar('userA', '?kind=shortcut')).map((s) => s.title)).toEqual(['Gerar contestação'])
    expect((await listar('userA', '?category=qualifica%C3%A7%C3%B5es')).map((s) => s.id)).toEqual([meuId])
    expect((await listar('userA', '?q=mato%20grosso')).map((s) => s.id)).toEqual([meuId])
    expect((await listar('userA', '?scope=mine')).every((s) => !s.is_platform)).toBe(true)
    expect((await listar('userA', '?scope=platform')).every((s) => s.is_platform)).toBe(true)
    expect((await req('userA', 'GET', '?scope=outro')).statusCode).toBe(400)
  })

  it('categorias do usuário + plataforma', async () => {
    expect((await req('userA', 'GET', '/categories')).json().data).toEqual(['Peças', 'Qualificações'])
    expect((await req('userB', 'GET', '/categories')).json().data).toEqual(['Peças'])
  })

  it('título repetido no mesmo tipo → 409; validações → 400', async () => {
    const dup = await req('userA', 'POST', '', { ...TEXTO, title: 'qualificação – estado de mt' })
    expect(dup.statusCode).toBe(409)
    expect(dup.json().error.code).toBe('SNIPPET_TITLE_TAKEN')
    expect((await req('userA', 'POST', '', { ...TEXTO, kind: 'outro' })).statusCode).toBe(400)
    expect((await req('userA', 'POST', '', { ...TEXTO, title: 'Outro', content: '   ' })).statusCode).toBe(400)
    expect((await req('userA', 'POST', '', { ...TEXTO, title: 'Longo', content: 'x'.repeat(20001) })).statusCode).toBe(400)
    expect((await req('userA', 'POST', '', { ...TEXTO, title: 'Atalho', kind: 'shortcut', legal_doc_type: 'nao-existe' })).statusCode).toBe(400)
  })

  it('aceita conteúdo no limite de 20.000 caracteres; legal_doc_type só em atalhos', async () => {
    const r = await req('userA', 'POST', '', { ...TEXTO, title: 'No limite', content: 'x'.repeat(20000), legal_doc_type: 'contestacao' })
    expect(r.statusCode).toBe(201)
    expect(r.json().data.legal_doc_type).toBeNull()
  })

  it('edita item próprio (parcial)', async () => {
    const r = await req('userA', 'PUT', `/${meuId}`, { category: 'Partes' })
    expect(r.statusCode).toBe(200)
    expect(r.json().data).toMatchObject({ category: 'Partes', title: TEXTO.title })
  })

  it('usuário não edita nem exclui item da plataforma (403); duplicar cria cópia pessoal', async () => {
    expect((await req('userA', 'PUT', `/${plataformaId}`, { title: 'Meu' })).statusCode).toBe(403)
    expect((await req('userA', 'DELETE', `/${plataformaId}`)).statusCode).toBe(403)

    const c1 = await req('userA', 'POST', `/${plataformaId}/duplicate`)
    expect(c1.statusCode).toBe(201)
    expect(c1.json().data).toMatchObject({ title: 'Gerar contestação', is_platform: false, kind: 'shortcut', legal_doc_type: 'contestacao' })
    const c2 = await req('userA', 'POST', `/${plataformaId}/duplicate`)
    expect(c2.json().data.title).toBe('Gerar contestação (cópia)')
    const cop = await TextSnippet.findByPk(c1.json().data.id)
    expect(cop?.get('slug')).toBeNull()
    expect(cop?.get('owner_id')).toBe(a.userA.id)
  })

  it('scope=platform só para SUPER-ADMIN, que também edita e exclui itens da plataforma', async () => {
    expect((await req('userA', 'POST', '', { ...TEXTO, title: 'Global', scope: 'platform' })).statusCode).toBe(403)
    const r = await req('superAdmin', 'POST', '', { ...TEXTO, title: 'Global', scope: 'platform' })
    expect(r.statusCode).toBe(201)
    expect(r.json().data.is_platform).toBe(true)
    expect((await listar('userB')).some((s) => s.title === 'Global')).toBe(true)
    expect((await req('superAdmin', 'PUT', `/${r.json().data.id}`, { title: 'Global 2' })).json().data.title).toBe('Global 2')
    expect((await req('superAdmin', 'DELETE', `/${r.json().data.id}`)).statusCode).toBe(204)
  })

  it('isolamento: B não vê, não edita, não duplica e não exclui itens de A (404)', async () => {
    expect((await listar('userB')).some((s) => s.id === meuId)).toBe(false)
    expect((await req('userB', 'PUT', `/${meuId}`, { title: 'x' })).statusCode).toBe(404)
    expect((await req('userB', 'POST', `/${meuId}/duplicate`)).statusCode).toBe(404)
    expect((await req('userB', 'DELETE', `/${meuId}`)).statusCode).toBe(404)
  })

  it('empresa suspensa → 403 ao escrever', async () => {
    expect((await req('suspended', 'POST', '', { ...TEXTO, title: 'Suspenso' })).statusCode).toBe(403)
  })

  it('exclui item próprio (204) e sem token → 401', async () => {
    expect((await req('userA', 'DELETE', `/${meuId}`)).statusCode).toBe(204)
    expect((await listar()).some((s) => s.id === meuId)).toBe(false)
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401)
  })
})

describe('Conjunto inicial da plataforma (seed)', () => {
  it('tem slugs únicos, títulos únicos por tipo e atalhos das seis peças exigidas (FR-029)', () => {
    const slugs = PLATFORM_SNIPPETS.map((s) => s.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    const titulos = PLATFORM_SNIPPETS.map((s) => `${s.kind}:${s.title.toLowerCase()}`)
    expect(new Set(titulos).size).toBe(titulos.length)
    const tipos = PLATFORM_SNIPPETS.filter((s) => s.kind === 'shortcut').map((s) => s.legal_doc_type)
    expect(tipos).toEqual(expect.arrayContaining(['contestacao', 'peticao_inicial', 'defesa', 'contrato', 'recurso', 'parecer']))
    for (const s of PLATFORM_SNIPPETS) {
      expect(s.title.length).toBeLessThanOrEqual(120)
      expect(s.category.length).toBeLessThanOrEqual(60)
      expect(s.content.length).toBeLessThanOrEqual(20000)
    }
  })
})
