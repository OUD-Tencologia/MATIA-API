import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { BuilderData } from '../../src/models/DocumentTemplate.js'
import { BuilderTemplateGenerator } from '../../src/services/docx/BuilderTemplateGenerator.js'
import { DocxValidator } from '../../src/services/docx/DocxValidator.js'
import { ImageInspector } from '../../src/services/docx/ImageInspector.js'
import { parseBuilderData } from '../../src/services/DocumentTemplateService.js'
import { inspectDocx } from '../helpers/docxInspect.js'

const logoBuf = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'images', 'logo.png'))
const logo = { buffer: logoBuf, info: ImageInspector.inspect(logoBuf, 2e6) }

const BASE: BuilderData = {
  layout: 'classic',
  office_name: 'Silva & Souza Advocacia',
  tagline: 'Escritório de Advocacia · Cuiabá, MT',
  address: 'Av. Brasil, 100 – Cuiabá/MT',
  phone: '(65) 3333-0000',
  email: 'contato@silvasouza.adv.br',
  website: 'silvasouza.adv.br',
  primary_color: '#1E3A5F',
  has_logo: true,
}

const header = (d: ReturnType<typeof inspectDocx>) => d.read(d.files.find((f) => /^word\/header\d*\.xml$/.test(f))!)
const footer = (d: ReturnType<typeof inspectDocx>) => d.read(d.files.find((f) => /^word\/footer\d*\.xml$/.test(f))!)

describe('BuilderTemplateGenerator', () => {
  it('classic: pacote válido, nome na cor principal, logo nas relações, contatos e "Página X de Y" no rodapé', async () => {
    const buf = await BuilderTemplateGenerator.generate(BASE, logo)
    expect(() => DocxValidator.validate(buf, 'x.docx')).not.toThrow()
    const d = inspectDocx(buf)
    expect(header(d)).toContain('Silva &amp; Souza Advocacia')
    expect(header(d)).toContain('1E3A5F')
    expect(d.files.some((f) => f.startsWith('word/media/'))).toBe(true)
    expect(footer(d)).toContain('silvasouza.adv.br')
    expect(footer(d)).toMatch(/PAGE/)
    expect(footer(d)).toMatch(/NUMPAGES/)
  })

  it('side_band: faixa ancorada na página atrás do texto, margem esquerda ampliada', async () => {
    const d = inspectDocx(await BuilderTemplateGenerator.generate({ ...BASE, layout: 'side_band' }, logo))
    expect(header(d)).toContain('<wp:anchor')
    expect(header(d)).toMatch(/behindDoc="1"/)
    expect(header(d)).toMatch(/relativeFrom="page"/)
    const esq = Number(d.document.match(/<w:pgMar[^>]*w:left="(\d+)"/)![1])
    expect(esq).toBeGreaterThan(3000)
    expect(footer(d)).toContain('contato@silvasouza.adv.br')
  })

  it('sem logo (has_logo false) não inclui imagem no classic', async () => {
    const d = inspectDocx(await BuilderTemplateGenerator.generate({ ...BASE, has_logo: false }, logo))
    expect(d.files.some((f) => f.startsWith('word/media/'))).toBe(false)
  })
})

describe('parseBuilderData', () => {
  it('normaliza e valida', () => {
    const r = parseBuilderData({ ...BASE, office_name: '  Silva   Adv  ', primary_color: '#1e3a5f', tagline: '' })
    expect(r).toMatchObject({ office_name: 'Silva Adv', primary_color: '#1E3A5F', tagline: undefined })
  })

  it.each([
    [{ ...BASE, layout: 'outro' }, /layout/],
    [{ ...BASE, office_name: '' }, /nome do escritório/],
    [{ ...BASE, office_name: 'x'.repeat(81) }, /80/],
    [{ ...BASE, primary_color: 'azul' }, /Cor/],
    [{ ...BASE, email: 'nao-e-email' }, /E-mail/],
  ])('rejeita %#', (dados, msg) => {
    expect(() => parseBuilderData(dados)).toThrow(msg)
  })
})
