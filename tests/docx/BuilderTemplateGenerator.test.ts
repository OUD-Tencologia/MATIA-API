import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { BuilderData } from '../../src/models/DocumentTemplate.js'
import { BuilderTemplateGenerator, textOnColor } from '../../src/services/docx/BuilderTemplateGenerator.js'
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

  it('centered: logo, nome e lema centralizados; contatos e numeração centralizados no rodapé', async () => {
    const buf = await BuilderTemplateGenerator.generate({ ...BASE, layout: 'centered' }, logo)
    expect(() => DocxValidator.validate(buf, 'x.docx')).not.toThrow()
    const d = inspectDocx(buf)
    const h = header(d)
    expect(h).toContain('Silva &amp; Souza Advocacia')
    expect((h.match(/<w:jc w:val="center"\/>/g) ?? []).length).toBeGreaterThanOrEqual(3)
    expect(h).not.toContain('<wp:anchor') // logo em linha, não flutuante
    expect(footer(d)).toContain('contato@silvasouza.adv.br')
    expect(footer(d)).toMatch(/NUMPAGES/)
  })

  it('top_band: faixa na largura da página, no topo, atrás do texto; margem superior maior', async () => {
    const buf = await BuilderTemplateGenerator.generate({ ...BASE, layout: 'top_band' }, logo)
    expect(() => DocxValidator.validate(buf, 'x.docx')).not.toThrow()
    const d = inspectDocx(buf)
    const h = header(d)
    expect(h).toMatch(/behindDoc="1"/)
    expect(h).toContain('cx="7562850"') // 794 px × 9525 = largura da A4
    expect(h).toContain('w:color w:val="FFFFFF"') // azul escuro → nome em branco
    expect(Number(d.document.match(/<w:pgMar[^>]*w:top="(\d+)"/)![1])).toBeGreaterThan(1701)
  })

  it('footer_band: faixa no pé da página com os contatos por cima', async () => {
    const buf = await BuilderTemplateGenerator.generate({ ...BASE, layout: 'footer_band', primary_color: '#7A1F2B' }, logo)
    expect(() => DocxValidator.validate(buf, 'x.docx')).not.toThrow()
    const d = inspectDocx(buf)
    const f = footer(d)
    expect(f).toMatch(/behindDoc="1"/)
    expect(f).toContain('<wp:posOffset>9791700</wp:posOffset>') // (1123 − 95) px × 9525
    expect(f).toContain('contato@silvasouza.adv.br')
    expect(f).toContain('w:color w:val="FFFFFF"')
    expect(Number(d.document.match(/<w:pgMar[^>]*w:bottom="(\d+)"/)![1])).toBeGreaterThan(1134)
  })

  it('fontes: timbre com heading_font e texto da peça com body_font (padrão do documento)', async () => {
    const d = inspectDocx(await BuilderTemplateGenerator.generate({ ...BASE, layout: 'centered', heading_font: 'Garamond', body_font: 'Times New Roman' }, logo))
    expect(header(d)).toContain('w:ascii="Garamond"')
    expect(d.read('word/styles.xml')).toMatch(/<w:docDefaults>[\s\S]*w:ascii="Times New Roman"/)
  })

  it('sem fontes (templates antigos): Georgia no timbre e Arial no texto', async () => {
    const d = inspectDocx(await BuilderTemplateGenerator.generate(BASE, logo))
    expect(header(d)).toContain('w:ascii="Georgia"')
    expect(d.read('word/styles.xml')).toMatch(/<w:docDefaults>[\s\S]*w:ascii="Arial"/)
  })

  it('texto sobre a faixa: branco em cor escura, escuro em cor clara', () => {
    expect(textOnColor('#1E3A5F')).toBe('FFFFFF')
    expect(textOnColor('#7A1F2B')).toBe('FFFFFF')
    expect(textOnColor('#F2C14E')).toBe('1A1A1A')
    expect(textOnColor('#FFFFFF')).toBe('1A1A1A')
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

  it('aceita os novos layouts e as fontes da lista; sem fonte usa o padrão', () => {
    for (const layout of ['centered', 'top_band', 'footer_band']) expect(parseBuilderData({ ...BASE, layout }).layout).toBe(layout)
    expect(parseBuilderData({ ...BASE, heading_font: 'Garamond', body_font: 'Calibri' })).toMatchObject({ heading_font: 'Garamond', body_font: 'Calibri' })
    expect(parseBuilderData(BASE)).toMatchObject({ heading_font: 'Georgia', body_font: 'Arial' })
  })

  it.each([
    [{ ...BASE, layout: 'outro' }, /layout/],
    [{ ...BASE, heading_font: 'Comic Sans MS' }, /Fonte/],
    [{ ...BASE, body_font: 42 }, /Fonte/],
    [{ ...BASE, office_name: '' }, /nome do escritório/],
    [{ ...BASE, office_name: 'x'.repeat(81) }, /80/],
    [{ ...BASE, primary_color: 'azul' }, /Cor/],
    [{ ...BASE, email: 'nao-e-email' }, /E-mail/],
  ])('rejeita %#', (dados, msg) => {
    expect(() => parseBuilderData(dados)).toThrow(msg)
  })
})
