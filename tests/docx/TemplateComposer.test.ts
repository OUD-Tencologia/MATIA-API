import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { getDefaultTemplate } from '../../src/services/docx/DefaultTemplate.js'
import { assembleDocument, removeLeadingHeading } from '../../src/services/docx/DocumentAssembler.js'
import { hasContentMarker, TemplateComposer } from '../../src/services/docx/TemplateComposer.js'
import { inspectDocx } from '../helpers/docxInspect.js'

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'docx')
const fixture = (nome: string) => readFileSync(path.join(fixtures, nome))

const PECA = [
  '# CONTESTAÇÃO',
  '',
  'EXCELENTÍSSIMO SENHOR DOUTOR JUIZ DE DIREITO DA 2ª VARA CÍVEL',
  '',
  'Processo nº 0001234-56.2024.8.26.0100',
  '',
  '## DOS FATOS',
  '',
  'O autor alega que **não houve** pagamento & pede *danos morais*.',
  '',
  '1. Primeiro pedido',
  '2. Segundo pedido',
  '   - detalhe',
  '',
  '> Art. 335. O réu poderá oferecer contestação...',
  '',
  '| Item | Valor |',
  '|---|---|',
  '| Danos | R$ 10.000,00 |',
  '',
  'Nestes termos, pede deferimento.',
  '',
  '[Local], [data].',
  '',
  '[Nome do Advogado]',
  'OAB/[UF] nº [número]',
].join('\n')

const HOJE = { date: new Date('2026-12-03T15:00:00Z'), timeZone: 'America/Cuiaba' }

describe('TemplateComposer com o Modelo MATIA', () => {
  it('gera um pacote válido: XML bem formado, estilos, numeração, título e rodapé do modelo', async () => {
    const buffer = await assembleDocument({
      template: await getDefaultTemplate(),
      title: 'Contestação – Processo 0001234-56.2024.8.26.0100',
      markdown: PECA,
      closing: { ...HOJE, city: 'Cuiabá' },
    })
    const d = inspectDocx(buffer)

    // Título na 1ª página (o "# CONTESTAÇÃO" da resposta foi substituído, não duplicado)
    expect(d.document).toContain('<w:pStyle w:val="MatiaTitle"/>')
    expect(d.text.match(/CONTESTAÇÃO/g)).toBeNull()
    expect(d.text).toContain('Contestação – Processo 0001234-56.2024.8.26.0100')
    // Fecho
    expect(d.text).toContain('Cuiabá, 3 de dezembro de 2026.')
    expect(d.text).not.toContain('[Nome do Advogado]')
    // Estilos Matia e numeração sem placeholders
    const styles = d.read('word/styles.xml')!
    for (const id of ['MatiaTitle', 'MatiaBody', 'MatiaHeading2', 'MatiaQuote', 'MatiaListParagraph', 'MatiaTable']) {
      expect(styles).toContain(`w:styleId="${id}"`)
    }
    expect(d.document).not.toContain('__MATIA_NUM_')
    const numbering = d.read('word/numbering.xml')!
    expect(numbering).toMatch(/<w:num w:numId="\d+">/)
    // Todos os numIds usados existem no numbering.xml
    for (const m of d.document.matchAll(/<w:numId w:val="(\d+)"\/>/g)) expect(numbering).toContain(`w:numId="${m[1]}"`)
    // sectPr preservado (A4, margens ABNT) e rodapé do próprio modelo (sem criar outro)
    expect(d.document).toMatch(/<w:pgSz w:w="11906" w:h="16838"/)
    expect(d.document.match(/<w:footerReference/g)).toHaveLength(1)
    expect(d.files.some((f) => f.includes('footerMatia'))).toBe(false)
    // Título nas propriedades
    expect(d.read('docProps/core.xml')).toContain('<dc:title>Contestação – Processo 0001234-56.2024.8.26.0100</dc:title>')
  })

  it('numeração do template não colide: ids novos acima dos existentes', async () => {
    const base = await getDefaultTemplate()
    const primeiro = await assembleDocument({ template: base, title: 'A', markdown: '1. a\n2. b', closing: HOJE })
    // Usa o resultado (que já tem numeração) como template de um segundo documento
    const segundo = inspectDocx(await assembleDocument({ template: primeiro, title: 'B', markdown: '- x', closing: HOJE }))
    const numbering = segundo.read('word/numbering.xml')!
    const ids = [...numbering.matchAll(/<w:num w:numId="(\d+)"/g)].map((m) => Number(m[1]))
    expect(new Set(ids).size).toBe(ids.length)
    // abstractNum vêm todos antes do primeiro num (exigência do schema)
    expect(numbering.lastIndexOf('<w:abstractNum ')).toBeLessThan(numbering.indexOf('<w:num '))
  })

  it('desempenho: peça de ~40 páginas com listas e tabelas compõe em menos de 3 s (SC-001)', async () => {
    const bloco = [
      '## Tópico',
      '',
      'Parágrafo longo de fundamentação jurídica com **destaques** e citações do art. 5º da Constituição. '.repeat(6),
      '',
      '1. item um\n2. item dois\n3. item três',
      '',
      '| Coluna A | Coluna B | Coluna C |\n|---|---|---|\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |',
      '',
    ].join('\n')
    const markdown = Array.from({ length: 60 }, () => bloco).join('\n')
    const template = await getDefaultTemplate()
    const inicio = performance.now()
    const buffer = await assembleDocument({ template, title: 'Peça longa', markdown, closing: HOJE })
    const ms = performance.now() - inicio
    expect(ms).toBeLessThan(3000)
    expect(inspectDocx(buffer).document.match(/<w:tbl>/g)).toHaveLength(60)
  })

  it('template sem rodapé ganha "Página X de Y"', async () => {
    const d = inspectDocx(await assembleDocument({ template: fixture('no-footer.docx'), title: 'T', markdown: 'Texto', closing: HOJE }))
    const footer = d.files.find((f) => /word\/footerMatia\d+\.xml/.test(f))!
    expect(footer).toBeTruthy()
    expect(d.read(footer)).toContain('PAGE')
    expect(d.read(footer)).toContain('NUMPAGES')
    expect(d.document).toMatch(/<w:footerReference w:type="default" r:id="rIdMatia\d+"\/>/)
    expect(d.read('[Content_Types].xml')).toContain(`PartName="/${footer}"`)
  })

  it('removeLeadingHeading só tira o título se ele abrir o texto', () => {
    expect(removeLeadingHeading('\n# CONTESTAÇÃO\n\nTexto')).toBe('\n\nTexto')
    expect(removeLeadingHeading('Texto\n\n# Título no meio')).toBe('Texto\n\n# Título no meio')
  })

  it('detecção do marcador', () => {
    expect(hasContentMarker(fixture('letterhead-marker.docx'))).toBe(true)
    expect(hasContentMarker(fixture('letterhead.docx'))).toBe(false)
    expect(hasContentMarker(Buffer.from('lixo'))).toBe(false)
  })

  it('pacote inválido lança erro de composição', async () => {
    await expect(TemplateComposer.compose({ template: Buffer.from('x'), bodyXml: '', lists: [], title: 't' })).rejects.toThrow(
      'ZIP'
    )
  })
})
