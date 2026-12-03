/**
 * Estilos `Matia*` e numeração de listas injetados no template (spec 001, research.md R2).
 *
 * Regras:
 *  - Estilos só são ADICIONADOS se o template não tiver um com o mesmo id (respeita o timbrado).
 *  - A fonte não é fixada nos estilos do corpo: herda o docDefaults do template.
 *  - A ordem dos elementos segue o schema do WordprocessingML — o Word recusa ("reparar") se não seguir.
 */

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

/** Medidas em twips (1 cm = 567). */
const CM = 567

export const MATIA_STYLE_IDS = {
  title: 'MatiaTitle',
  h1: 'MatiaHeading1',
  h2: 'MatiaHeading2',
  h3: 'MatiaHeading3',
  body: 'MatiaBody',
  quote: 'MatiaQuote',
  list: 'MatiaListParagraph',
  code: 'MatiaCode',
  tableText: 'MatiaTableText',
  signature: 'MatiaSignature',
  table: 'MatiaTable',
} as const

function paragraphStyle(id: string, name: string, pPr: string, rPr = '', extra = ''): string {
  return (
    `<w:style w:type="paragraph" w:customStyle="1" w:styleId="${id}">` +
    `<w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="${MATIA_STYLE_IDS.body}"/>${extra}<w:qFormat/>` +
    `<w:pPr>${pPr}</w:pPr>` +
    (rPr ? `<w:rPr>${rPr}</w:rPr>` : '') +
    `</w:style>`
  )
}

/** Estilos injetados, na ordem em que aparecem no styles.xml. */
export const MATIA_STYLES: Array<{ id: string; xml: string }> = [
  {
    id: MATIA_STYLE_IDS.title,
    xml: paragraphStyle(
      MATIA_STYLE_IDS.title,
      'Matia Título',
      '<w:keepNext/><w:spacing w:before="0" w:after="360" w:line="276" w:lineRule="auto"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/>',
      '<w:b/><w:bCs/><w:caps/><w:sz w:val="28"/><w:szCs w:val="28"/>'
    ),
  },
  {
    id: MATIA_STYLE_IDS.h1,
    xml: paragraphStyle(
      MATIA_STYLE_IDS.h1,
      'Matia Título 1',
      '<w:keepNext/><w:keepLines/><w:spacing w:before="360" w:after="180" w:line="276" w:lineRule="auto"/><w:outlineLvl w:val="0"/>',
      '<w:b/><w:bCs/><w:caps/><w:sz w:val="24"/><w:szCs w:val="24"/>'
    ),
  },
  {
    id: MATIA_STYLE_IDS.h2,
    xml: paragraphStyle(
      MATIA_STYLE_IDS.h2,
      'Matia Título 2',
      '<w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="120" w:line="276" w:lineRule="auto"/><w:outlineLvl w:val="1"/>',
      '<w:b/><w:bCs/><w:sz w:val="24"/><w:szCs w:val="24"/>'
    ),
  },
  {
    id: MATIA_STYLE_IDS.h3,
    xml: paragraphStyle(
      MATIA_STYLE_IDS.h3,
      'Matia Título 3',
      '<w:keepNext/><w:keepLines/><w:spacing w:before="200" w:after="120" w:line="276" w:lineRule="auto"/><w:outlineLvl w:val="2"/>',
      '<w:b/><w:bCs/><w:i/><w:iCs/><w:sz w:val="24"/><w:szCs w:val="24"/>'
    ),
  },
  {
    // Corpo: justificado, 1,5 linha, recuo de 1ª linha 1,25 cm, 6 pt depois
    id: MATIA_STYLE_IDS.body,
    xml: paragraphStyle(
      MATIA_STYLE_IDS.body,
      'Matia Corpo',
      `<w:spacing w:before="0" w:after="120" w:line="360" w:lineRule="auto"/><w:ind w:firstLine="${Math.round(1.25 * CM)}"/><w:jc w:val="both"/>`,
      '<w:sz w:val="24"/><w:szCs w:val="24"/>'
    ),
  },
  {
    // Citação longa (ABNT): recuo de 4 cm, 10 pt, espaçamento simples
    id: MATIA_STYLE_IDS.quote,
    xml: paragraphStyle(
      MATIA_STYLE_IDS.quote,
      'Matia Citação',
      `<w:spacing w:before="120" w:after="240" w:line="240" w:lineRule="auto"/><w:ind w:left="${4 * CM}"/><w:jc w:val="both"/>`,
      '<w:sz w:val="20"/><w:szCs w:val="20"/>'
    ),
  },
  {
    id: MATIA_STYLE_IDS.list,
    xml: paragraphStyle(
      MATIA_STYLE_IDS.list,
      'Matia Lista',
      '<w:spacing w:before="0" w:after="80" w:line="360" w:lineRule="auto"/><w:contextualSpacing/><w:jc w:val="both"/>',
      '<w:sz w:val="24"/><w:szCs w:val="24"/>'
    ),
  },
  {
    id: MATIA_STYLE_IDS.code,
    xml: paragraphStyle(
      MATIA_STYLE_IDS.code,
      'Matia Código',
      `<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:left="${CM}"/>`,
      '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:sz w:val="20"/><w:szCs w:val="20"/>'
    ),
  },
  {
    id: MATIA_STYLE_IDS.tableText,
    xml: paragraphStyle(
      MATIA_STYLE_IDS.tableText,
      'Matia Texto de Tabela',
      '<w:spacing w:before="40" w:after="40" w:line="240" w:lineRule="auto"/>',
      '<w:sz w:val="20"/><w:szCs w:val="20"/>'
    ),
  },
  {
    id: MATIA_STYLE_IDS.signature,
    xml: paragraphStyle(
      MATIA_STYLE_IDS.signature,
      'Matia Assinatura',
      '<w:keepNext/><w:keepLines/><w:spacing w:before="0" w:after="0" w:line="276" w:lineRule="auto"/><w:jc w:val="center"/>',
      '<w:sz w:val="24"/><w:szCs w:val="24"/>'
    ),
  },
  {
    id: MATIA_STYLE_IDS.table,
    xml:
      `<w:style w:type="table" w:customStyle="1" w:styleId="${MATIA_STYLE_IDS.table}">` +
      '<w:name w:val="Matia Tabela"/><w:basedOn w:val="TableNormal"/><w:uiPriority w:val="59"/>' +
      '<w:tblPr><w:tblBorders>' +
      ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
        .map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`)
        .join('') +
      '</w:tblBorders><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr>' +
      '</w:style>',
  },
]

/** Estilos base que os `Matia*` referenciam (basedOn). Adicionados só se faltarem. */
const BASE_STYLES: Array<{ id: string; xml: string }> = [
  {
    id: 'Normal',
    xml: '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>',
  },
  {
    id: 'TableNormal',
    xml:
      '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/>' +
      '<w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>',
  },
]

/** styles.xml mínimo, para templates sem estilos (fonte padrão Arial 12). */
export function emptyStylesXml(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="${W_NS}">` +
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/>' +
    '<w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="pt-BR" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>' +
    '<w:pPrDefault/></w:docDefaults>' +
    '</w:styles>'
  )
}

function hasStyle(stylesXml: string, id: string): boolean {
  return new RegExp(`w:styleId="${id}"`).test(stylesXml)
}

/** Acrescenta ao styles.xml os estilos Matia (e as bases) que faltarem. */
export function mergeStyles(stylesXml: string | null): string {
  let xml = stylesXml ?? emptyStylesXml()
  const faltando = [...BASE_STYLES, ...MATIA_STYLES].filter((s) => !hasStyle(xml, s.id)).map((s) => s.xml)
  if (!faltando.length) return xml
  const fim = xml.lastIndexOf('</w:styles>')
  if (fim < 0) throw new Error('styles.xml inválido: sem </w:styles>')
  xml = xml.slice(0, fim) + faltando.join('') + xml.slice(fim)
  return xml
}

// ─── Numeração ──────────────────────────────────────────────────────────────

export interface ListDefinition {
  ordered: boolean
  /** Lista numerada que não começa em 1 (ex.: "3." no markdown) */
  start?: number
}

const BULLETS = ['•', '◦', '▪']

function abstractNumXml(abstractId: number, ordered: boolean): string {
  const niveis = [0, 1, 2]
    .map((lvl) => {
      const left = Math.round((0.75 + lvl * 0.75) * CM)
      const hanging = Math.round(0.5 * CM)
      const formato = ordered
        ? `<w:numFmt w:val="${['decimal', 'lowerLetter', 'lowerRoman'][lvl]}"/><w:lvlText w:val="%${lvl + 1}${lvl === 0 ? '.' : ')'}"/>`
        : `<w:numFmt w:val="bullet"/><w:lvlText w:val="${BULLETS[lvl]}"/>`
      return (
        `<w:lvl w:ilvl="${lvl}"><w:start w:val="1"/>${formato}<w:lvlJc w:val="left"/>` +
        `<w:pPr><w:ind w:left="${left}" w:hanging="${hanging}"/></w:pPr>` +
        (ordered ? '' : '<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/></w:rPr>') +
        `</w:lvl>`
      )
    })
    .join('')
  return `<w:abstractNum w:abstractNumId="${abstractId}"><w:multiLevelType w:val="hybridMultilevel"/>${niveis}</w:abstractNum>`
}

function maxAttr(xml: string, tag: string, attr: string): number {
  let max = 0
  const re = new RegExp(`<w:${tag}\\b[^>]*\\bw:${attr}="(\\d+)"`, 'g')
  for (const m of xml.matchAll(re)) max = Math.max(max, Number(m[1]))
  return max
}

/**
 * Cria um `abstractNum` + `num` por lista do documento (assim cada lista numerada recomeça em 1),
 * com ids acima dos que o template já usa. Devolve o numbering.xml e os numIds na ordem das listas.
 */
export function buildNumbering(existingXml: string | null, lists: ListDefinition[]): { xml: string; numIds: number[] } {
  let xml =
    existingXml ??
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${W_NS}"></w:numbering>`
  if (!lists.length) return { xml, numIds: [] }

  let abstractId = maxAttr(xml, 'abstractNum', 'abstractNumId')
  let numId = maxAttr(xml, 'num', 'numId')
  const abstracts: string[] = []
  const nums: string[] = []
  const numIds: number[] = []
  for (const lista of lists) {
    abstractId++
    numId++
    abstracts.push(abstractNumXml(abstractId, lista.ordered))
    const override =
      lista.ordered && lista.start && lista.start > 1
        ? `<w:lvlOverride w:ilvl="0"><w:startOverride w:val="${lista.start}"/></w:lvlOverride>`
        : ''
    nums.push(`<w:num w:numId="${numId}"><w:abstractNumId w:val="${abstractId}"/>${override}</w:num>`)
    numIds.push(numId)
  }

  // Schema: todos os abstractNum vêm antes de qualquer num
  const primeiroNum = xml.search(/<w:num\b/)
  if (primeiroNum >= 0) {
    xml = xml.slice(0, primeiroNum) + abstracts.join('') + xml.slice(primeiroNum)
  } else {
    const fim = xml.lastIndexOf('</w:numbering>')
    xml = xml.slice(0, fim) + abstracts.join('') + xml.slice(fim)
  }
  // `w:numIdMacAtCleanup` (se existir) é o último filho; os num entram antes dele
  const cleanup = xml.search(/<w:numIdMacAtCleanup\b/)
  const pos = cleanup >= 0 ? cleanup : xml.lastIndexOf('</w:numbering>')
  xml = xml.slice(0, pos) + nums.join('') + xml.slice(pos)
  return { xml, numIds }
}
