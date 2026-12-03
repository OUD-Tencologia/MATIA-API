import { describe, expect, it } from 'vitest'
import { MarkdownToOoxml, escapeXml } from '../../src/services/docx/MarkdownToOoxml.js'
import { parseXml } from '../helpers/docxInspect.js'

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const wrap = (corpo: string) => `<w:document ${W}><w:body>${corpo}</w:body></w:document>`

function converter(md: string) {
  const c = new MarkdownToOoxml()
  const xml = c.convert(md)
  parseXml(wrap(xml)) // sempre bem formado
  return { xml, lists: c.lists }
}

describe('MarkdownToOoxml', () => {
  it('títulos 1–3 viram os estilos MatiaHeading', () => {
    const { xml } = converter('# Um\n\n## Dois\n\n### Três\n\n#### Quatro')
    expect(xml).toContain('<w:pStyle w:val="MatiaHeading1"/>')
    expect(xml).toContain('<w:pStyle w:val="MatiaHeading2"/>')
    expect(xml.match(/MatiaHeading3/g)).toHaveLength(2) // nível 4 vira 3
  })

  it('negrito, itálico, tachado e código inline', () => {
    const { xml } = converter('a **b** *c* ~~d~~ `e` ***f***')
    expect(xml).toMatch(/<w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">b</)
    expect(xml).toMatch(/<w:i\/><w:iCs\/><\/w:rPr><w:t xml:space="preserve">c</)
    expect(xml).toContain('<w:strike/>')
    expect(xml).toContain('Courier New')
    expect(xml).toMatch(/<w:b\/><w:bCs\/><w:i\/><w:iCs\/><\/w:rPr><w:t xml:space="preserve">f</)
  })

  it('parágrafo usa MatiaBody; endereçamento em maiúsculas fica sem recuo e à esquerda', () => {
    const { xml } = converter('EXCELENTÍSSIMO SENHOR JUIZ DE DIREITO\n\nTexto comum.')
    expect(xml).toContain('<w:pStyle w:val="MatiaBody"/><w:ind w:firstLine="0"/><w:jc w:val="left"/>')
    expect(xml).toContain('<w:pStyle w:val="MatiaBody"/></w:pPr><w:r><w:t xml:space="preserve">Texto comum.')
  })

  it('quebra de linha simples vira <w:br/> (como no chat, breaks: true)', () => {
    const { xml } = converter('linha 1\nlinha 2')
    expect(xml).toContain('<w:r><w:br/></w:r>')
  })

  it('listas numeradas e com marcadores, aninhadas, com numIds provisórios', () => {
    const { xml, lists } = converter('1. um\n2. dois\n   - sub\n     - subsub\n\n- solto\n\n3. três')
    expect(lists[0]).toEqual({ ordered: true, start: 1 })
    expect(lists[1]!.ordered).toBe(false)
    expect(xml).toContain('<w:ilvl w:val="1"/><w:numId w:val="__MATIA_NUM_1__"/>')
    expect(xml).toContain('<w:ilvl w:val="2"/>')
    expect(lists.at(-1)).toEqual({ ordered: true, start: 3 })
  })

  it('lista de tarefas mostra a caixinha', () => {
    const { xml } = converter('- [x] feito\n- [ ] pendente')
    expect(xml).toContain('☒ ')
    expect(xml).toContain('☐ ')
  })

  it('citação usa MatiaQuote e separador vira borda inferior', () => {
    const { xml } = converter('> Art. 5º Todos são iguais.\n\n---')
    expect(xml).toContain('<w:pStyle w:val="MatiaQuote"/>')
    expect(xml).toContain('<w:pBdr><w:bottom')
  })

  it('tabela com cabeçalho em negrito e linhas completadas', () => {
    const { xml } = converter('| Pedido | Valor |\n|---|---:|\n| Danos | R$ 10.000 |\n| Custas |')
    expect(xml).toContain('<w:tbl>')
    expect(xml).toContain('<w:tblHeader/>')
    expect(xml.match(/<w:tc>/g)).toHaveLength(6)
    expect(xml).toContain('<w:jc w:val="right"/>')
  })

  it('escapa & < > e remove caracteres de controle', () => {
    const { xml } = converter('Silva & Souza: a < b > c \u0007')
    expect(xml).toContain('Silva &amp; Souza: a &lt; b &gt; c')
    expect(xml).not.toContain('\u0007')
    expect(escapeXml('"x"')).toBe('&quot;x&quot;')
  })

  it('bloco de código vira parágrafos monoespaçados', () => {
    const { xml } = converter('```\nlinha a\nlinha b\n```')
    expect(xml.match(/MatiaCode/g)).toHaveLength(2)
  })

  it('link mostra o endereço entre parênteses', () => {
    const { xml } = converter('[Planalto](https://www.planalto.gov.br)')
    expect(xml).toContain('Planalto')
    expect(xml).toContain(' (https://www.planalto.gov.br)')
  })

  it('markdown vazio não quebra', () => {
    expect(converter('').xml).toBe('')
  })
})
