/**
 * Converte o markdown da resposta da IA em parágrafos WordprocessingML (spec 001, research.md R2).
 *
 * Usa o lexer do `marked` com as MESMAS opções do chat (gfm + breaks), para o Word corresponder ao
 * que o usuário viu. Suporta: títulos 1–3, parágrafos, negrito/itálico/tachado, código, listas
 * numeradas e com marcadores (aninhadas até 3 níveis, inclusive tarefas), citação, separador,
 * tabelas, links e quebras de linha.
 *
 * As listas recebem numIds provisórios (`__MATIA_NUM_<n>__`); o TemplateComposer troca pelos ids
 * reais depois de mesclar o numbering.xml do template.
 */
import { Lexer, type Token, type Tokens } from 'marked'
import { MATIA_STYLE_IDS as S, type ListDefinition } from './OoxmlStyles.js'

/** Largura útil de uma página A4 com margens 3 cm + 2 cm, em twips. */
/** Área útil padrão (A4, margens ABNT), usada quando o XML não passa pelo compositor. */
export const DEFAULT_TEXT_WIDTH = 9071

/**
 * Largura relativa à área útil do template, em milésimos. O TemplateComposer troca pelo valor em
 * twips calculado a partir do sectPr do template (margens maiores, ex.: faixa lateral).
 */
export function widthPlaceholder(permil: number): string {
  return `__MATIA_TW_${Math.round(permil)}__`
}

/** Troca os marcadores de largura pela fração da área útil informada. */
export function resolveWidths(xml: string, textWidth: number): string {
  return xml.replace(/__MATIA_TW_(\d+)__/g, (_m, p: string) => String(Math.floor((textWidth * Number(p)) / 1000)))
}

interface RunFormat {
  bold?: boolean
  italic?: boolean
  strike?: boolean
  code?: boolean
  link?: boolean
}

interface ParagraphOptions {
  style: string
  /** Propriedades extras (já na ordem do schema), inseridas depois do pStyle */
  numPr?: { level: number; numId: string }
  indentLeft?: number
  noFirstLineIndent?: boolean
  alignLeft?: boolean
  borderBottom?: boolean
}

/** Remove caracteres proibidos no XML 1.0 e escapa os especiais. */
export function escapeXml(texto: string): string {
  return texto
    // biome-ignore lint/suspicious/noControlCharactersInRegex: remove caracteres de controle proibidos em XML (intencional)
    .replace(/[^\u0009\u000A\u000D -퟿-�\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function numPlaceholder(index: number): string {
  return `__MATIA_NUM_${index}__`
}

export function runXml(texto: string, f: RunFormat = {}): string {
  if (!texto) return ''
  const rPr =
    (f.code ? '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>' : '') +
    (f.bold ? '<w:b/><w:bCs/>' : '') +
    (f.italic ? '<w:i/><w:iCs/>' : '') +
    (f.strike ? '<w:strike/>' : '') +
    (f.link ? '<w:color w:val="0563C1"/>' : '') +
    (f.code ? '<w:sz w:val="20"/><w:szCs w:val="20"/>' : '') +
    (f.link ? '<w:u w:val="single"/>' : '')
  // Tabulações viram <w:tab/>; o resto vai num <w:t> preservando espaços
  const partes = texto.split('\t')
  const conteudo = partes
    .map((p, i) => (i > 0 ? '<w:tab/>' : '') + (p ? `<w:t xml:space="preserve">${escapeXml(p)}</w:t>` : ''))
    .join('')
  return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}${conteudo}</w:r>`
}

const BREAK_RUN = '<w:r><w:br/></w:r>'

export function paragraphXml(runs: string, o: ParagraphOptions): string {
  let pPr = `<w:pStyle w:val="${o.style}"/>`
  if (o.numPr) pPr += `<w:numPr><w:ilvl w:val="${o.numPr.level}"/><w:numId w:val="${o.numPr.numId}"/></w:numPr>`
  if (o.borderBottom) pPr += '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr>'
  if (o.indentLeft !== undefined) pPr += `<w:ind w:left="${o.indentLeft}"/>`
  else if (o.noFirstLineIndent) pPr += '<w:ind w:firstLine="0"/>'
  if (o.alignLeft) pPr += '<w:jc w:val="left"/>'
  return `<w:p><w:pPr>${pPr}</w:pPr>${runs}</w:p>`
}

function textoPuro(tokens: Token[] | undefined, fallback = ''): string {
  if (!tokens?.length) return fallback
  return tokens
    .map((t: any) => (t.tokens ? textoPuro(t.tokens, t.text ?? '') : t.type === 'br' ? '\n' : (t.text ?? '')))
    .join('')
}

/** Linhas como "EXCELENTÍSSIMO SENHOR JUIZ..." — sem recuo de 1ª linha e alinhadas à esquerda. */
function pareceEnderecamento(texto: string): boolean {
  const t = texto.trim()
  return t.length > 0 && t.length <= 250 && /[A-ZÀ-Ú]/.test(t) && t === t.toUpperCase()
}

export class MarkdownToOoxml {
  /** Listas encontradas, na ordem em que receberam numIds provisórios. */
  readonly lists: ListDefinition[] = []

  /** Converte um trecho de markdown. Pode ser chamado várias vezes (as listas acumulam). */
  convert(markdown: string): string {
    const tokens = new Lexer({ gfm: true, breaks: true }).lex(markdown ?? '')
    return this.blocks(tokens, {})
  }

  private blocks(tokens: Token[], ctx: { quote?: boolean; listLevel?: number }): string {
    return tokens.map((t) => this.block(t, ctx)).join('')
  }

  private block(token: Token, ctx: { quote?: boolean; listLevel?: number }): string {
    switch (token.type) {
      case 'space':
      case 'def':
        return ''
      case 'heading': {
        const t = token as Tokens.Heading
        const style = t.depth <= 1 ? S.h1 : t.depth === 2 ? S.h2 : S.h3
        return paragraphXml(this.inline(t.tokens), { style })
      }
      case 'paragraph': {
        const t = token as Tokens.Paragraph
        if (ctx.quote) return paragraphXml(this.inline(t.tokens), { style: S.quote })
        const enderecamento = pareceEnderecamento(textoPuro(t.tokens, t.text))
        return paragraphXml(this.inline(t.tokens), {
          style: S.body,
          noFirstLineIndent: enderecamento,
          alignLeft: enderecamento,
        })
      }
      case 'text': {
        // Texto solto no nível de bloco (ex.: item de lista "tight")
        const t = token as Tokens.Text
        const runs = t.tokens ? this.inline(t.tokens) : this.textRuns(t.text, {})
        return paragraphXml(runs, { style: ctx.quote ? S.quote : S.body })
      }
      case 'blockquote':
        return this.blocks((token as Tokens.Blockquote).tokens, { ...ctx, quote: true })
      case 'hr':
        return paragraphXml('', { style: S.body, borderBottom: true, noFirstLineIndent: true })
      case 'code': {
        const linhas = (token as Tokens.Code).text.split(/\r?\n/)
        return linhas.map((l) => paragraphXml(runXml(l), { style: S.code })).join('')
      }
      case 'list':
        return this.list(token as Tokens.List, ctx.listLevel ?? 0)
      case 'table':
        return this.table(token as Tokens.Table)
      case 'html': {
        const texto = (token as Tokens.HTML).text.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '').trim()
        return texto ? paragraphXml(this.textRuns(texto, {}), { style: S.body }) : ''
      }
      default: {
        const texto = (token as any).text
        return texto ? paragraphXml(this.textRuns(String(texto), {}), { style: S.body }) : ''
      }
    }
  }

  private list(lista: Tokens.List, level: number): string {
    const nivel = Math.min(level, 2)
    const index = this.lists.length
    const start = typeof lista.start === 'number' ? lista.start : 1
    this.lists.push({ ordered: lista.ordered, start })
    const numId = numPlaceholder(index)
    const recuo = Math.round((0.75 + nivel * 0.75) * 567)

    return lista.items
      .map((item) => {
        let primeiro = true
        const prefixo = item.task ? (item.checked ? '☒ ' : '☐ ') : ''
        return item.tokens
          .map((t) => {
            if (t.type === 'list') return this.list(t as Tokens.List, level + 1)
            if (t.type === 'space') return ''
            if (t.type === 'checkbox') return ''
            const inline = (t as any).tokens
              ? this.inline((t as any).tokens)
              : this.textRuns(String((t as any).text ?? ''), {})
            const runs = (primeiro && prefixo ? runXml(prefixo) : '') + inline
            if (t.type !== 'text' && t.type !== 'paragraph') return this.block(t, { listLevel: level + 1 })
            const p = primeiro
              ? paragraphXml(runs, { style: S.list, numPr: { level: nivel, numId } })
              : paragraphXml(runs, { style: S.list, indentLeft: recuo })
            primeiro = false
            return p
          })
          .join('')
      })
      .join('')
  }

  private table(t: Tokens.Table): string {
    const colunas = Math.max(1, t.header.length)
    const largura = widthPlaceholder(1000 / colunas)
    const larguraTotal = widthPlaceholder(Math.floor(1000 / colunas) * colunas)
    const celula = (cell: Tokens.TableCell, header: boolean, align: string | null) => {
      const jc = align === 'center' ? 'center' : align === 'right' ? 'right' : null
      const runs = this.inline(cell.tokens, header ? { bold: true } : {})
      const p = `<w:p><w:pPr><w:pStyle w:val="${S.tableText}"/>${jc ? `<w:jc w:val="${jc}"/>` : ''}</w:pPr>${runs}</w:p>`
      const shd = header ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ''
      return `<w:tc><w:tcPr><w:tcW w:w="${largura}" w:type="dxa"/>${shd}</w:tcPr>${p}</w:tc>`
    }
    const linha = (cells: Tokens.TableCell[], header: boolean) => {
      // Linhas com menos células que o cabeçalho: completa para a tabela ficar retangular
      const completas = [...cells]
      while (completas.length < colunas) completas.push({ text: '', tokens: [], header, align: null } as any)
      const trPr = header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''
      return `<w:tr>${trPr}${completas
        .slice(0, colunas)
        .map((c, i) => celula(c, header, t.align[i] ?? null))
        .join('')}</w:tr>`
    }
    const grid = Array.from({ length: colunas }, () => `<w:gridCol w:w="${largura}"/>`).join('')
    return (
      '<w:tbl>' +
      `<w:tblPr><w:tblStyle w:val="${S.table}"/><w:tblW w:w="${larguraTotal}" w:type="dxa"/>` +
      '<w:tblBorders>' +
      ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
        .map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`)
        .join('') +
      '</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>' +
      `<w:tblGrid>${grid}</w:tblGrid>` +
      linha(t.header, true) +
      t.rows.map((r) => linha(r, false)).join('') +
      '</w:tbl>' +
      // O Word exige um parágrafo depois de uma tabela no fim da célula/corpo; aqui dá respiro
      paragraphXml('', { style: S.body, noFirstLineIndent: true })
    )
  }

  private inline(tokens: Token[] | undefined, f: RunFormat = {}): string {
    if (!tokens) return ''
    return tokens
      .map((t: any) => {
        switch (t.type) {
          case 'strong':
            return this.inline(t.tokens, { ...f, bold: true })
          case 'em':
            return this.inline(t.tokens, { ...f, italic: true })
          case 'del':
            return this.inline(t.tokens, { ...f, strike: true })
          case 'codespan':
            return runXml(decodeEntities(t.text), { ...f, code: true })
          case 'br':
            return BREAK_RUN
          case 'link': {
            const texto = textoPuro(t.tokens, t.text)
            const runs = this.inline(t.tokens, { ...f, link: true })
            const href = String(t.href ?? '')
            const mostrarUrl = href && !href.startsWith('#') && href !== texto && `mailto:${texto}` !== href
            return runs + (mostrarUrl ? runXml(` (${href})`, f) : '')
          }
          case 'image':
            return t.text ? runXml(`[${t.text}]`, { ...f, italic: true }) : ''
          case 'html':
            return this.textRuns(String(t.text).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''), f)
          case 'text':
            return t.tokens ? this.inline(t.tokens, f) : this.textRuns(decodeEntities(t.text), f)
          case 'escape':
            return this.textRuns(decodeEntities(t.text), f)
          default:
            return t.text ? this.textRuns(decodeEntities(String(t.text)), f) : ''
        }
      })
      .join('')
  }

  /** Texto com quebras de linha (\n) viradas em <w:br/>. */
  private textRuns(texto: string, f: RunFormat): string {
    return texto
      .split('\n')
      .map((linha, i) => (i > 0 ? BREAK_RUN : '') + runXml(linha, f))
      .join('')
  }
}

/** O lexer do marked devolve alguns textos com entidades HTML (&amp;, &quot;...). */
function decodeEntities(texto: string): string {
  return texto
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}
