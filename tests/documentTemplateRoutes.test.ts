import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { buildTestApp, createActors, type Actors } from './helpers/authTokens.js'
import { minioStore } from './helpers/minioMock.js'
import { multipart } from './helpers/multipartBody.js'
import { inspectDocx } from './helpers/docxInspect.js'
import documentTemplateRoutes from '../src/routes/documentTemplateRoutes.js'

const fx = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')
const docx = (n: string) => readFileSync(path.join(fx, 'docx', n))
const LOGO = readFileSync(path.join(fx, 'images', 'logo.png'))

const BUILDER = {
  layout: 'classic',
  office_name: 'Silva Advocacia',
  tagline: 'Desde 1987',
  primary_color: '#1E3A5F',
}

describe('Rotas /api/document-templates', () => {
  let app: FastifyInstance
  let a: Actors
  const url = '/api/document-templates'

  beforeAll(async () => {
    await sequelize.sync({ force: true })
    app = await buildTestApp(documentTemplateRoutes, url)
    a = await createActors(app)
  })

  afterAll(async () => {
    await app.close()
    await sequelize.close()
  })

  const enviar = (actor: 'userA' | 'userB' | 'suspended', arquivo: string, fields: Record<string, string> = {}, nome = arquivo) => {
    const m = multipart(fields, { file: { buffer: docx(arquivo), filename: nome } })
    return app.inject({ method: 'POST', url: `${url}/upload`, headers: { ...a[actor].auth, ...m.headers }, payload: m.payload })
  }
  const montar = (actor: 'userA' | 'userB', data: object, logo?: Buffer) => {
    const m = multipart({ data: JSON.stringify(data) }, logo ? { logo: { buffer: logo, filename: 'logo.png', contentType: 'image/png' } } : {})
    return app.inject({ method: 'POST', url: `${url}/builder`, headers: { ...a[actor].auth, ...m.headers }, payload: m.payload })
  }
  const listar = async (actor: 'userA' | 'userB' = 'userA') =>
    (await app.inject({ method: 'GET', url, headers: a[actor].auth })).json().data as any[]

  let uploadId = ''
  let builderId = ''

  it('upload: valida, guarda no MinIO do dono, usa o nome do arquivo e detecta o marcador', async () => {
    const res = await enviar('userA', 'letterhead-marker.docx', {}, 'Timbrado_Amaral.docx')
    expect(res.statusCode).toBe(201)
    const t = res.json().data
    expect(t).toMatchObject({ name: 'Timbrado Amaral', source: 'upload', original_filename: 'Timbrado_Amaral.docx', has_content_marker: true, is_default: false, builder_data: null })
    uploadId = t.id
    expect([...minioStore.keys()].some((k) => k.startsWith(`users/${a.userA.id}/templates/${t.id}/`))).toBe(true)
  })

  it('upload sem nome repetido ganha sufixo; nome informado repetido → 409', async () => {
    expect((await enviar('userA', 'letterhead.docx', {}, 'Timbrado_Amaral.docx')).json().data.name).toBe('Timbrado Amaral (2)')
    const r = await enviar('userA', 'letterhead.docx', { name: 'timbrado amaral' })
    expect(r.statusCode).toBe(409)
    expect(r.json().error.code).toBe('TEMPLATE_NAME_TAKEN')
  })

  it.each([
    ['protected.docx', 422, 'TEMPLATE_PROTECTED'],
    ['macro.docm', 422, 'TEMPLATE_MACRO_NOT_ALLOWED'],
    ['corrupted.docx', 422, 'TEMPLATE_CORRUPTED'],
    ['not-word.docx', 415, 'TEMPLATE_INVALID_FORMAT'],
  ])('upload de %s → %i %s', async (arquivo, status, code) => {
    const r = await enviar('userA', arquivo)
    expect(r.statusCode).toBe(status)
    expect(r.json().error.code).toBe(code)
  })

  it('builder: gera o .docx, guarda o logo e devolve logo_url; is_default marca padrão', async () => {
    const res = await montar('userA', { ...BUILDER, name: 'Meu timbre', is_default: true }, LOGO)
    expect(res.statusCode).toBe(201)
    const t = res.json().data
    builderId = t.id
    expect(t).toMatchObject({ name: 'Meu timbre', source: 'builder', is_default: true, builder_data: { ...BUILDER, has_logo: true } })
    expect(t.logo_url).toContain('logo-')
    const lista = await listar()
    expect(lista[0].id).toBe(builderId) // padrão primeiro
  })

  it('builder valida os dados (400) e o logo (415)', async () => {
    expect((await montar('userA', { ...BUILDER, primary_color: 'azul' })).statusCode).toBe(400)
    const svg = await montar('userA', BUILDER, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))
    expect(svg.statusCode).toBe(415)
  })

  it('marcar outro como padrão desmarca o anterior (só um padrão)', async () => {
    const r = await app.inject({ method: 'POST', url: `${url}/${uploadId}/default`, headers: a.userA.auth })
    expect(r.json().data.is_default).toBe(true)
    const padroes = (await listar()).filter((t) => t.is_default)
    expect(padroes.map((t) => t.id)).toEqual([uploadId])
  })

  it('editar o builder regenera o arquivo e remove o antigo; remove_logo tira o logo', async () => {
    const antes = [...minioStore.keys()].filter((k) => k.includes(`/templates/${builderId}/`) && k.endsWith('.docx'))
    const m = multipart({ data: JSON.stringify({ ...BUILDER, layout: 'side_band', office_name: 'Silva & Filhos' }), remove_logo: 'true', name: 'Timbre novo' })
    const r = await app.inject({ method: 'PUT', url: `${url}/${builderId}`, headers: { ...a.userA.auth, ...m.headers }, payload: m.payload })
    expect(r.statusCode).toBe(200)
    expect(r.json().data).toMatchObject({ name: 'Timbre novo', logo_url: null, builder_data: { layout: 'side_band', office_name: 'Silva & Filhos', has_logo: false } })
    const depois = [...minioStore.keys()].filter((k) => k.includes(`/templates/${builderId}/`))
    expect(depois.some((k) => antes.includes(k))).toBe(false)
    expect(depois.some((k) => k.includes('logo-'))).toBe(false)
    const docxAtual = minioStore.get(depois.find((k) => k.endsWith('.docx'))!)!.buffer
    expect(inspectDocx(docxAtual).read(inspectDocx(docxAtual).files.find((f) => /header/.test(f) && f.endsWith('.xml'))!)).toContain('Silva &amp; Filhos')
  })

  it('template enviado só pode ser renomeado', async () => {
    const m = multipart({ data: JSON.stringify(BUILDER) })
    const r = await app.inject({ method: 'PUT', url: `${url}/${uploadId}`, headers: { ...a.userA.auth, ...m.headers }, payload: m.payload })
    expect(r.statusCode).toBe(400)
  })

  it('duplicar cria cópia com arquivo próprio e não padrão', async () => {
    const r = await app.inject({ method: 'POST', url: `${url}/${uploadId}/duplicate`, headers: a.userA.auth })
    expect(r.statusCode).toBe(201)
    expect(r.json().data).toMatchObject({ name: 'Timbrado Amaral (cópia)', is_default: false, source: 'upload' })
  })

  it('file-url devolve URL com o nome do template', async () => {
    const r = await app.inject({ method: 'GET', url: `${url}/${uploadId}/file-url`, headers: a.userA.auth })
    expect(r.json().data.url).toContain(encodeURIComponent('Timbrado Amaral.docx'))
  })

  it('outro usuário: não lista, e editar/ver/excluir → 404', async () => {
    expect(await listar('userB')).toEqual([])
    for (const [method, sufixo] of [['GET', '/file-url'], ['POST', '/default'], ['POST', '/duplicate'], ['DELETE', '']] as const) {
      const r = await app.inject({ method, url: `${url}/${uploadId}${sufixo}`, headers: a.userB.auth })
      expect(r.statusCode, `${method} ${sufixo}`).toBe(404)
    }
  })

  it('empresa suspensa → 403', async () => {
    const r = await enviar('suspended', 'letterhead.docx')
    expect(r.statusCode).toBe(403)
    expect(r.json().error.code).toBe('COMPANY_SUSPENDED')
  })

  it('excluir remove o registro e os arquivos', async () => {
    const r = await app.inject({ method: 'DELETE', url: `${url}/${builderId}`, headers: a.userA.auth })
    expect(r.statusCode).toBe(204)
    expect((await listar()).some((t) => t.id === builderId)).toBe(false)
    expect([...minioStore.keys()].some((k) => k.includes(`/templates/${builderId}/`))).toBe(false)
  })
})
