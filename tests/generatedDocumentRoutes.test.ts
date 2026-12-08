import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import { minioStore } from './helpers/minioMock.js'
import { inspectDocx } from './helpers/docxInspect.js'
import generatedDocumentRoutes from '../src/routes/generatedDocumentRoutes.js'
import { rateLimitPlugin } from '../src/plugins/ratelimit.js'
import Conversation from '../src/models/conversation.js'
import Messages from '../src/models/messages.js'
import DocumentTemplate from '../src/models/DocumentTemplate.js'
import UserSignature from '../src/models/UserSignature.js'
import GeneratedDocument from '../src/models/GeneratedDocument.js'

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'docx')

const PECA = [
  '# CONTESTAÇÃO',
  '',
  'EXCELENTÍSSIMO SENHOR DOUTOR JUIZ DE DIREITO',
  '',
  'Processo nº 0001234-56.2024.8.26.0100',
  '',
  'Texto da defesa.',
  '',
  'Nestes termos, pede deferimento.',
  '',
  'Local, data.',
  '',
  '[Nome do Advogado]',
].join('\n')

async function conversa(userId: string, mensagens: Array<{ role: 'user' | 'assistant'; content: string; metadata?: object }>) {
  const c = await Conversation.create({ user_id: userId, title: 'Conversa', is_favorite: false } as any)
  const id = c.get('id') as string
  const base = Date.now() - 100_000
  const criadas: string[] = []
  for (const [i, m] of mensagens.entries()) {
    const msg = await Messages.create({ conversations_id: id, ...m, created_at: new Date(base + i * 1000) } as any)
    criadas.push(msg.get('id') as string)
  }
  return { id, mensagens: criadas }
}

describe('Rotas /api/generated-documents', () => {
  let app: FastifyInstance
  let a: Actors
  let conversaA: { id: string; mensagens: string[] }
  let conversaVaziaA: { id: string }
  let conversaB: { id: string }
  let templateB: string

  beforeAll(async () => {
    await sequelize.sync({ force: true })
    // Como no server.ts: o limite da rota (20/min por usuário) vem do plugin global (spec 004).
    // Limite geral alto só para não interferir nas dezenas de requisições desta suíte.
    app = await buildTestApp(async (f) => {
      await f.register(rateLimitPlugin, { globalMax: 10_000 })
      await f.register(generatedDocumentRoutes)
    }, '/gd')
    a = await createActors(app)

    conversaA = await conversa(a.userA.id, [
      { role: 'user', content: 'Gere uma contestação para o processo 0001234-56.2024.8.26.0100' },
      { role: 'assistant', content: PECA, metadata: { legal_doc_type: 'contestacao' } },
      { role: 'user', content: 'Qual o prazo?' },
      { role: 'assistant', content: 'O prazo é de 15 dias úteis.' },
      { role: 'user', content: 'gera em word' },
      { role: 'assistant', content: 'Preparei o documento...', metadata: { kind: 'docx_offer' } },
    ])
    conversaVaziaA = await conversa(a.userA.id, [{ role: 'user', content: 'oi' }])
    conversaB = await conversa(a.userB.id, [{ role: 'assistant', content: PECA }])
    const t = await DocumentTemplate.create({
      owner_id: a.userB.id,
      name: 'Timbrado B',
      source: 'upload',
      storage_key: `users/${a.userB.id}/templates/x.docx`,
      file_size: 10,
    })
    templateB = t.get('id') as string
  })

  afterAll(async () => {
    await app.close()
    await sequelize.close()
  })

  describe('GET /suggestion', () => {
    it('seleciona a última peça (ignora a resposta curta da oferta) e sugere o título', async () => {
      const res = await app.inject({ method: 'GET', url: `/gd/suggestion?conversation_id=${conversaA.id}`, headers: a.userA.auth })
      expect(res.statusCode).toBe(200)
      const d = res.json().data
      expect(d.selected_message_id).toBe(conversaA.mensagens[1])
      expect(d.suggested_title).toBe('Contestação – Processo 0001234-56.2024.8.26.0100')
      expect(d.candidates).toHaveLength(2)
      expect(d.candidates[0].excerpt.length).toBeLessThanOrEqual(200)
      expect(d).toMatchObject({ templates: [], default_template_id: null, has_signature: false, skip_confirmation: false })
    })

    it('message_id escolhe outra resposta', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/gd/suggestion?conversation_id=${conversaA.id}&message_id=${conversaA.mensagens[3]}`,
        headers: a.userA.auth,
      })
      expect(res.json().data.selected_message_id).toBe(conversaA.mensagens[3])
    })

    it('conversa sem resposta da IA → 422 NO_DOCUMENT_CONTENT', async () => {
      const res = await app.inject({ method: 'GET', url: `/gd/suggestion?conversation_id=${conversaVaziaA.id}`, headers: a.userA.auth })
      expect(res.statusCode).toBe(422)
      expect(res.json().error.code).toBe('NO_DOCUMENT_CONTENT')
    })

    it('conversa de outro usuário → 404', async () => {
      const res = await app.inject({ method: 'GET', url: `/gd/suggestion?conversation_id=${conversaB.id}`, headers: a.userA.auth })
      expect(res.statusCode).toBe(404)
    })

    it('sem token → 401', async () => {
      const res = await app.inject({ method: 'GET', url: `/gd/suggestion?conversation_id=${conversaA.id}` })
      expect(res.statusCode).toBe(401)
    })
  })

  describe('POST /', () => {
    it('gera o DOCX no Modelo MATIA, salva no MinIO do dono e devolve a URL', async () => {
      const res = await app.inject({ method: 'POST', url: '/gd', headers: a.userA.auth, payload: { conversation_id: conversaA.id } })
      expect(res.statusCode).toBe(201)
      const { document, download_url } = res.json().data
      expect(document).toMatchObject({
        title: 'Contestação – Processo 0001234-56.2024.8.26.0100',
        filename: 'contestacao-processo-0001234-56-2024-8-26-0100.docx',
        legal_doc_type: 'contestacao',
        template_id: null,
        template_name_snapshot: 'Modelo MATIA',
        included_signature: false,
        conversation_id: conversaA.id,
        source_message_id: conversaA.mensagens[1],
      })
      expect(download_url).toContain(`users/${a.userA.id}/generated/${document.id}.docx`)
      const arquivo = minioStore.get(`users/${a.userA.id}/generated/${document.id}.docx`)!
      expect(arquivo.buffer.length).toBe(document.file_size)
      const docx = inspectDocx(arquivo.buffer)
      expect(docx.text).toContain('Contestação – Processo 0001234-56.2024.8.26.0100')
      expect(docx.text).not.toContain('[Nome do Advogado]')
    })

    it('título editado vira o título e o nome do arquivo', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/gd',
        headers: a.userA.auth,
        payload: { conversation_id: conversaA.id, title: '  Defesa do Sr. José  ' },
      })
      expect(res.json().data.document).toMatchObject({ title: 'Defesa do Sr. José', filename: 'defesa-do-sr-jose.docx' })
    })

    it('usa o template padrão do usuário e inclui a assinatura cadastrada', async () => {
      const key = `users/${a.userA.id}/templates/padrao.docx`
      minioStore.set(key, { buffer: readFileSync(path.join(fixtures, 'letterhead.docx')), contentType: 'x' })
      await DocumentTemplate.create({ owner_id: a.userA.id, name: 'Silva Advocacia', source: 'upload', storage_key: key, file_size: 1, is_default: true })
      await UserSignature.create({
        owner_id: a.userA.id,
        display_name: 'Ana Souza',
        qualification: 'Advogada',
        oab_number: '215876',
        oab_uf: 'sp',
        city: 'Florianópolis',
      })

      const res = await app.inject({ method: 'POST', url: '/gd', headers: a.userA.auth, payload: { conversation_id: conversaA.id } })
      const { document } = res.json().data
      expect(document.template_name_snapshot).toBe('Silva Advocacia')
      expect(document.included_signature).toBe(true)
      const docx = inspectDocx(minioStore.get(`users/${a.userA.id}/generated/${document.id}.docx`)!.buffer)
      expect(docx.text).toContain('Ana Souza')
      expect(docx.text).toContain('Advogada - OAB nº 215876/SP')
      expect(docx.text).toMatch(/Florianópolis, \d{1,2} de \w+ de \d{4}\./)
      expect(docx.text).not.toContain('TEXTO DE EXEMPLO DO TIMBRADO') // corpo antigo do timbrado sai
      expect(docx.files.some((f) => f.startsWith('word/header'))).toBe(true) // cabeçalho fica

      // template_id: null força o Modelo MATIA; include_signature: false tira a assinatura
      const semNada = await app.inject({
        method: 'POST',
        url: '/gd',
        headers: a.userA.auth,
        payload: { conversation_id: conversaA.id, template_id: null, include_signature: false },
      })
      expect(semNada.json().data.document).toMatchObject({ template_name_snapshot: 'Modelo MATIA', included_signature: false })
      const semAssinatura = inspectDocx(minioStore.get(`users/${a.userA.id}/generated/${semNada.json().data.document.id}.docx`)!.buffer)
      expect(semAssinatura.text).not.toContain('OAB nº 215876')
    })

    it('assinatura com imagem: imagem em word/media, relação e desenho antes do nome', async () => {
      const imgKey = `users/${a.userA.id}/signature/assinatura.png`
      minioStore.set(imgKey, { buffer: readFileSync(path.join(fixtures, '..', 'images', 'signature.png')), contentType: 'image/png' })
      await UserSignature.update({ image_storage_key: imgKey, closing_text: 'Termos em que, pede deferimento.' }, { where: { owner_id: a.userA.id } })

      const res = await app.inject({ method: 'POST', url: '/gd', headers: a.userA.auth, payload: { conversation_id: conversaA.id, template_id: null } })
      const docx = inspectDocx(minioStore.get(`users/${a.userA.id}/generated/${res.json().data.document.id}.docx`)!.buffer)
      const midia = docx.files.find((f) => /^word\/media\/matia-.*\.png$/.test(f))
      expect(midia).toBeTruthy()
      const rels = docx.read('word/_rels/document.xml.rels')!
      const relId = rels.match(new RegExp(`Id="([^"]+)"[^>]*Target="${midia!.slice('word/'.length)}"`))?.[1]
      expect(relId).toBeTruthy()
      expect(docx.document).toContain(`r:embed="${relId}"`)
      expect(docx.document).not.toContain('__MATIA_IMG_signature__')
      expect(docx.document.indexOf('<w:drawing>')).toBeLessThan(docx.document.indexOf('Ana Souza'))
      expect(docx.read('[Content_Types].xml')).toMatch(/Extension="png"/i)

      // MinIO sem a imagem: gera assim mesmo, sem o desenho
      minioStore.delete(imgKey)
      const semImg = await app.inject({ method: 'POST', url: '/gd', headers: a.userA.auth, payload: { conversation_id: conversaA.id, template_id: null } })
      expect(semImg.statusCode).toBe(201)
      const d2 = inspectDocx(minioStore.get(`users/${a.userA.id}/generated/${semImg.json().data.document.id}.docx`)!.buffer)
      expect(d2.document).not.toContain('<w:drawing>')
      expect(d2.text).toContain('Ana Souza')
    })

    it('template de outro usuário → 404, sem cair no padrão', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/gd',
        headers: a.userA.auth,
        payload: { conversation_id: conversaA.id, template_id: templateB },
      })
      expect(res.statusCode).toBe(404)
    })

    it('conversa de outro usuário → 404; conversa sem resposta → 422', async () => {
      expect((await app.inject({ method: 'POST', url: '/gd', headers: a.userA.auth, payload: { conversation_id: conversaB.id } })).statusCode).toBe(404)
      expect((await app.inject({ method: 'POST', url: '/gd', headers: a.userA.auth, payload: { conversation_id: conversaVaziaA.id } })).statusCode).toBe(422)
    })

    it('empresa suspensa → 403', async () => {
      const c = await conversa(a.suspended.id, [{ role: 'assistant', content: PECA }])
      const res = await app.inject({ method: 'POST', url: '/gd', headers: a.suspended.auth, payload: { conversation_id: c.id } })
      expect(res.statusCode).toBe(403)
      expect(res.json().error.code).toBe('COMPANY_SUSPENDED')
    })

    it('valida o corpo (conversation_id obrigatório e UUID)', async () => {
      expect((await app.inject({ method: 'POST', url: '/gd', headers: a.userA.auth, payload: {} })).statusCode).toBe(400)
      expect((await app.inject({ method: 'POST', url: '/gd', headers: a.userA.auth, payload: { conversation_id: 'x' } })).statusCode).toBe(400)
    })
  })

  describe('GET /:id/download-url', () => {
    it('dono recebe URL nova com o nome do arquivo; outro usuário → 404', async () => {
      const doc = await GeneratedDocument.findOne({ where: { owner_id: a.userA.id } })
      const id = doc!.get('id') as string
      const res = await app.inject({ method: 'GET', url: `/gd/${id}/download-url`, headers: a.userA.auth })
      expect(res.statusCode).toBe(200)
      expect(res.json().data.url).toContain(`name=${encodeURIComponent(doc!.get('filename') as string)}`)
      expect(res.json().data.expires_at).toBeTruthy()
      expect((await app.inject({ method: 'GET', url: `/gd/${id}/download-url`, headers: a.userB.auth })).statusCode).toBe(404)
    })
  })

  describe('Meus Documentos (GET /, PATCH /:id, DELETE /:id)', () => {
    let usuario: Actors['userA']
    const ids: Record<string, string> = {}

    /** Documento direto no banco (com arquivo no MinIO falso), com data controlada. */
    async function doc(conversationId: string, title: string, legal: string | null, created: string) {
      const d = await GeneratedDocument.create({
        owner_id: usuario.id,
        conversation_id: conversationId,
        template_name_snapshot: 'Modelo MATIA',
        title,
        filename: 'x.docx',
        legal_doc_type: legal,
        included_signature: false,
        storage_key: `users/${usuario.id}/generated/${title}.docx`,
        file_size: 100,
        created_at: new Date(created),
      } as any)
      minioStore.set(d.get('storage_key') as string, { buffer: Buffer.from('docx'), contentType: 'application/octet-stream' })
      return d.get('id') as string
    }

    beforeAll(async () => {
      // Usuário só desta suíte: as listas não se misturam com os documentos gerados acima
      usuario = a.userA
      const c1 = await conversa(usuario.id, [{ role: 'assistant', content: PECA }])
      const c2 = await conversa(usuario.id, [{ role: 'assistant', content: PECA }])
      await Conversation.update({ title: 'Ação de cobrança' }, { where: { id: c1.id } })
      ids.contestacao = await doc(c1.id, 'LIB Contestação – Processo 123', 'contestacao', '2026-11-10T12:00:00Z')
      ids.recurso = await doc(c2.id, 'LIB Recurso de apelação', 'recurso', '2026-11-20T12:00:00Z')
      ids.parecer = await doc(c2.id, 'LIB Parecer sobre férias', 'parecer', '2026-11-30T12:00:00Z')
    })

    const listar = (qs = '') => app.inject({ method: 'GET', url: `/gd?q=LIB${qs}`, headers: a.userA.auth })

    it('lista do mais recente ao mais antigo, com título da conversa e paginação', async () => {
      const res = await listar()
      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body.data.map((d: any) => d.id)).toEqual([ids.parecer, ids.recurso, ids.contestacao])
      expect(body.data[2].conversation_title).toBe('Ação de cobrança')
      expect(body.data[0]).not.toHaveProperty('storage_key')
      expect(body.meta).toMatchObject({ page: 1, limit: 20, total: 3, totalPages: 1 })

      const p2 = (await listar('&limit=2&page=2')).json()
      expect(p2.data.map((d: any) => d.id)).toEqual([ids.contestacao])
      expect(p2.meta).toMatchObject({ page: 2, total: 3, totalPages: 2 })
    })

    it('busca no título (sem diferenciar maiúsculas), filtro por tipo e período', async () => {
      const ids_ = async (qs: string) => (await app.inject({ method: 'GET', url: `/gd?${qs}`, headers: a.userA.auth })).json().data.map((d: any) => d.id)
      expect(await ids_('q=lib recurso')).toEqual([ids.recurso])
      expect(await ids_('q=LIB&legal_doc_type=contestacao')).toEqual([ids.contestacao])
      expect(await ids_('q=LIB&from=2026-11-15&to=2026-11-20')).toEqual([ids.recurso])
      expect(await ids_('q=LIB&to=2026-11-10')).toEqual([ids.contestacao])
    })

    it('filtros inválidos → 400', async () => {
      expect((await listar('&legal_doc_type=xyz')).statusCode).toBe(400)
      expect((await listar('&from=ontem')).statusCode).toBe(400)
      expect((await listar('&from=2026-11-20&to=2026-11-10')).statusCode).toBe(400)
      expect((await listar('&limit=500')).statusCode).toBe(400)
    })

    it('isolamento: B não vê, não renomeia nem exclui documentos de A', async () => {
      const lista = await app.inject({ method: 'GET', url: '/gd?q=LIB', headers: a.userB.auth })
      expect(lista.json().data).toEqual([])
      const ren = await app.inject({ method: 'PATCH', url: `/gd/${ids.recurso}`, headers: a.userB.auth, payload: { title: 'X' } })
      expect(ren.statusCode).toBe(404)
      const del = await app.inject({ method: 'DELETE', url: `/gd/${ids.recurso}`, headers: a.userB.auth })
      expect(del.statusCode).toBe(404)
      expect(await GeneratedDocument.findByPk(ids.recurso)).not.toBeNull()
    })

    it('renomear recalcula o nome do arquivo usado no download', async () => {
      const res = await app.inject({ method: 'PATCH', url: `/gd/${ids.recurso}`, headers: a.userA.auth, payload: { title: '  LIB Apelação   – Sr. João  ' } })
      expect(res.statusCode).toBe(200)
      expect(res.json().data).toMatchObject({ title: 'LIB Apelação – Sr. João', filename: 'lib-apelacao-sr-joao.docx' })
      const url = await app.inject({ method: 'GET', url: `/gd/${ids.recurso}/download-url`, headers: a.userA.auth })
      expect(url.json().data.url).toContain('name=lib-apelacao-sr-joao.docx')
      const vazio = await app.inject({ method: 'PATCH', url: `/gd/${ids.recurso}`, headers: a.userA.auth, payload: { title: '   ' } })
      expect(vazio.statusCode).toBe(400)
    })

    it('excluir remove o registro e o arquivo no MinIO', async () => {
      const key = (await GeneratedDocument.findByPk(ids.parecer))!.get('storage_key') as string
      expect(minioStore.has(key)).toBe(true)
      const res = await app.inject({ method: 'DELETE', url: `/gd/${ids.parecer}`, headers: a.userA.auth })
      expect(res.statusCode).toBe(204)
      expect(await GeneratedDocument.findByPk(ids.parecer)).toBeNull()
      expect(minioStore.has(key)).toBe(false)
      expect((await app.inject({ method: 'DELETE', url: `/gd/${ids.parecer}`, headers: a.userA.auth })).statusCode).toBe(404)
    })

    it('empresa suspensa não renomeia nem exclui → 403', async () => {
      const c = await conversa(a.suspended.id, [{ role: 'assistant', content: PECA }])
      usuario = a.suspended
      const id = await doc(c.id, 'LIB Suspensa', null, '2026-11-01T12:00:00Z')
      const ren = await app.inject({ method: 'PATCH', url: `/gd/${id}`, headers: a.suspended.auth, payload: { title: 'Novo' } })
      expect(ren.statusCode).toBe(403)
      expect((await app.inject({ method: 'DELETE', url: `/gd/${id}`, headers: a.suspended.auth })).statusCode).toBe(403)
    })

    it('sem token → 401', async () => {
      expect((await app.inject({ method: 'GET', url: '/gd' })).statusCode).toBe(401)
    })
  })

  it('rate limit: 20 gerações por minuto por usuário', async () => {
    const c = await conversa(a.superAdmin.id, [{ role: 'assistant', content: 'Texto curto.' }])
    const status: number[] = []
    for (let i = 0; i < 21; i++) {
      const res = await app.inject({ method: 'POST', url: '/gd', headers: a.superAdmin.auth, payload: { conversation_id: c.id } })
      status.push(res.statusCode)
    }
    expect(status.slice(0, 20).every((s) => s === 201)).toBe(true)
    expect(status[20]).toBe(429)
    expect(status.includes(500)).toBe(false)
    // outro usuário não é afetado pelo limite do primeiro
    const outro = await app.inject({ method: 'GET', url: `/gd/suggestion?conversation_id=${c.id}`, headers: a.userB.auth })
    expect(outro.statusCode).toBe(404)
  })
})
