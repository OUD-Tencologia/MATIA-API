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
import signatureRoutes from '../src/routes/signatureRoutes.js'
import { signatureImageExtent } from '../src/services/SignatureService.js'

const fx = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'images')
const IMG = readFileSync(path.join(fx, 'signature.png'))
const IMG_COLORIDA = readFileSync(path.join(fx, 'signature-colored.png'))

const DADOS = {
  display_name: 'Ana Souza',
  qualification: 'Advogada',
  oab_number: '0215876',
  oab_uf: 'sp',
  city: 'Cuiabá',
  closing_text: 'Termos em que, pede deferimento.',
}

type Quem = 'userA' | 'userB' | 'suspended'

describe('Rotas /api/signature', () => {
  let app: FastifyInstance
  let a: Actors
  const url = '/api/signature'

  beforeAll(async () => {
    await sequelize.sync({ force: true })
    app = await buildTestApp(signatureRoutes, url)
    a = await createActors(app)
  })

  afterAll(async () => {
    await app.close()
    await sequelize.close()
  })

  const salvar = (quem: Quem, data: object, image?: { buffer: Buffer; filename?: string }) => {
    const m = multipart(
      { data: JSON.stringify(data) },
      image ? { image: { buffer: image.buffer, filename: image.filename ?? 'assinatura.png', contentType: 'image/png' } } : {}
    )
    return app.inject({ method: 'PUT', url, headers: { ...a[quem].auth, ...m.headers }, payload: m.payload })
  }
  const ler = async (quem: Quem = 'userA') => (await app.inject({ method: 'GET', url, headers: a[quem].auth })).json().data
  const chavesDe = (quem: Quem) => [...minioStore.keys()].filter((k) => k.startsWith(`users/${a[quem].id}/signature/`))

  it('sem assinatura: GET → data null', async () => {
    expect(await ler()).toBeNull()
  })

  it('upsert cria, normaliza (UF maiúscula) e devolve formatted_line', async () => {
    const r = await salvar('userA', DADOS)
    expect(r.statusCode).toBe(200)
    expect(r.json().data).toMatchObject({
      display_name: 'Ana Souza',
      oab_uf: 'SP',
      city: 'Cuiabá',
      image_url: null,
      formatted_line: 'Advogada - OAB nº 0215876/SP',
      warnings: [],
    })
  })

  it('upsert de novo atualiza a mesma assinatura (uma por usuário)', async () => {
    const id = (await ler()).id
    const r = await salvar('userA', { ...DADOS, qualification: 'Procuradora', city: '' })
    expect(r.json().data).toMatchObject({ id, qualification: 'Procuradora', city: null })
  })

  it.each([
    [{ oab_number: '12345678' }, 'SIGNATURE_INVALID_OAB'],
    [{ oab_number: 'AB12' }, 'SIGNATURE_INVALID_OAB'],
    [{ oab_uf: 'XX' }, 'ERR_1000'],
    [{ display_name: '  ' }, 'ERR_1000'],
    [{ closing_text: 'x'.repeat(201) }, 'ERR_1000'],
  ])('valida %o → 400 %s', async (campo, code) => {
    const r = await salvar('userA', { ...DADOS, ...campo })
    expect(r.statusCode).toBe(400)
    expect(r.json().error.code).toBe(code)
  })

  it('aceita OAB suplementar com letra ("12345A")', async () => {
    expect((await salvar('userA', { ...DADOS, oab_number: '12345a' })).json().data.oab_number).toBe('12345A')
  })

  it('imagem: guarda no MinIO do dono e devolve image_url; trocar apaga a anterior', async () => {
    const r = await salvar('userA', DADOS, { buffer: IMG })
    expect(r.statusCode).toBe(200)
    expect(r.json().data.image_url).toContain(`users/${a.userA.id}/signature/`)
    const primeira = chavesDe('userA')
    expect(primeira).toHaveLength(1)

    await salvar('userA', DADOS, { buffer: IMG })
    const segunda = chavesDe('userA')
    expect(segunda).toHaveLength(1)
    expect(segunda[0]).not.toBe(primeira[0])
  })

  it('salvar só os dados mantém a imagem', async () => {
    expect((await salvar('userA', DADOS)).json().data.image_url).not.toBeNull()
  })

  it('imagem com fundo colorido: salva com aviso IMAGE_BACKGROUND_NOT_WHITE', async () => {
    const r = await salvar('userA', DADOS, { buffer: IMG_COLORIDA })
    expect(r.statusCode).toBe(200)
    expect(r.json().data.warnings).toContain('IMAGE_BACKGROUND_NOT_WHITE')
  })

  it('imagem que não é PNG/JPG → 415; acima de 1 MB → 413', async () => {
    const svg = await salvar('userA', DADOS, { buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), filename: 'a.svg' })
    expect(svg.statusCode).toBe(415)
    const grande = Buffer.concat([IMG, Buffer.alloc(1024 * 1024)])
    expect((await salvar('userA', DADOS, { buffer: grande })).statusCode).toBe(413)
  })

  it('DELETE /image remove só a imagem', async () => {
    const r = await app.inject({ method: 'DELETE', url: `${url}/image`, headers: a.userA.auth })
    expect(r.statusCode).toBe(200)
    expect(r.json().data).toMatchObject({ display_name: 'Ana Souza', image_url: null })
    expect(chavesDe('userA')).toHaveLength(0)
  })

  it('isolamento: B não vê nem altera a assinatura de A', async () => {
    expect(await ler('userB')).toBeNull()
    await salvar('userB', { ...DADOS, display_name: 'Bruno Lima' })
    expect((await ler('userA')).display_name).toBe('Ana Souza')
    expect((await ler('userB')).display_name).toBe('Bruno Lima')
  })

  it('empresa suspensa → 403 ao salvar', async () => {
    const r = await salvar('suspended', DADOS)
    expect(r.statusCode).toBe(403)
  })

  it('DELETE / remove a assinatura (e a imagem); de novo → 404', async () => {
    await salvar('userA', DADOS, { buffer: IMG })
    const r = await app.inject({ method: 'DELETE', url, headers: a.userA.auth })
    expect(r.statusCode).toBe(204)
    expect(await ler()).toBeNull()
    expect(chavesDe('userA')).toHaveLength(0)
    expect((await app.inject({ method: 'DELETE', url, headers: a.userA.auth })).statusCode).toBe(404)
  })

  it('sem token → 401', async () => {
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401)
  })
})

describe('signatureImageExtent', () => {
  it('mantém a proporção dentro de 6 × 2,5 cm', () => {
    expect(signatureImageExtent({ width: 100, height: 50 })).toEqual({ widthEmu: 952_500, heightEmu: 476_250 })
    const larga = signatureImageExtent({ width: 1200, height: 300 })
    expect(larga.widthEmu).toBe(2_160_000)
    expect(larga.heightEmu).toBe(540_000)
    const alta = signatureImageExtent({ width: 400, height: 400 })
    expect(alta.heightEmu).toBe(900_000)
    expect(alta.widthEmu).toBe(900_000)
  })
})
