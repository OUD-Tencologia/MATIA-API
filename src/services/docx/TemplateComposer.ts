/**
 * Monta o DOCX final: template (.docx do usuário ou Modelo MATIA) + corpo gerado (spec 001, research.md R1).
 *
 *  1. Abre o template com PizZip.
 *  2. Mescla estilos `Matia*` e a numeração das listas sem sobrescrever os do template.
 *  3. Corpo:
 *     - com o marcador `{@conteudo}`: o docxtemplater troca o parágrafo do marcador pelo corpo
 *       (ele junta o marcador mesmo quando o Word o quebra em vários runs);
 *     - sem marcador: troca todos os filhos de <w:body>, preservando o último <w:sectPr>
 *       (cabeçalho, rodapé, margens, tamanho de página).
 *  4. Template sem rodapé: cria rodapé "Página X de Y". Com rodapé próprio: não mexe (FR-010).
 *  5. Título nas propriedades do documento (docProps/core.xml).
 *
 * Nada fora do corpo é tocado: o papel timbrado (formas, faixas, imagens) fica intacto.
 */
import { randomUUID } from 'node:crypto'
import Docxtemplater from 'docxtemplater'
import PizZip from 'pizzip'
import { DEFAULT_TEXT_WIDTH, escapeXml, numPlaceholder, resolveWidths } from './MarkdownToOoxml.js'
import { buildNumbering, mergeStyles, type ListDefinition } from './OoxmlStyles.js'

const NS = {
  w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  pkgRels: 'http://schemas.openxmlformats.org/package/2006/relationships',
}
const REL = {
  officeDocument: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
  styles: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles',
  numbering: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering',
  footer: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer',
  image: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
  core: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
}
const CONTENT_TYPE = {
  styles: 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml',
  numbering: 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml',
  footer: 'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml',
  core: 'application/vnd.openxmlformats-package.core-properties+xml',
}

export const CONTENT_MARKER = '{@conteudo}'

export interface ComposeImage {
  /** Placeholder usado no corpo no lugar do r:id (ex.: `__MATIA_IMG_signature__`) */
  placeholder: string
  buffer: Buffer
  extension: 'png' | 'jpeg'
}

export interface ComposeInput {
  template: Buffer
  /** Corpo em WordprocessingML (parágrafos/tabelas), com numIds provisórios das listas */
  bodyXml: string
  lists: ListDefinition[]
  title: string
  images?: ComposeImage[]
}

export class TemplateCompositionError extends Error {}

// ─── utilitários de pacote ─────────────────────────────────────────────────

function ler(zip: PizZip, caminho: string): string | null {
  const f = zip.file(caminho)
  return f ? f.asText() : null
}

function relsPathOf(partPath: string): string {
  const i = partPath.lastIndexOf('/')
  return `${partPath.slice(0, i + 1)}_rels/${partPath.slice(i + 1)}.rels`
}

function resolverAlvo(partPath: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const base = partPath.slice(0, partPath.lastIndexOf('/') + 1)
  const partes = (base + target).split('/')
  const pilha: string[] = []
  for (const p of partes) {
    if (p === '..') pilha.pop()
    else if (p !== '.' && p !== '') pilha.push(p)
  }
  return pilha.join('/')
}

class Rels {
  xml: string
  constructor(
    private zip: PizZip,
    private path: string
  ) {
    this.xml =
      ler(zip, path) ??
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${NS.pkgRels}"></Relationships>`
  }

  find(type: string): { id: string; target: string } | null {
    for (const m of this.xml.matchAll(/<Relationship\b[^>]*>/g)) {
      const tag = m[0]
      if (attr(tag, 'Type') === type) return { id: attr(tag, 'Id')!, target: attr(tag, 'Target')! }
    }
    return null
  }

  add(type: string, target: string): string {
    const usados = new Set([...this.xml.matchAll(/\bId="([^"]+)"/g)].map((m) => m[1]))
    let n = 1
    while (usados.has(`rIdMatia${n}`)) n++
    const id = `rIdMatia${n}`
    const fim = this.xml.lastIndexOf('</Relationships>')
    const rel = `<Relationship Id="${id}" Type="${type}" Target="${escapeXml(target)}"/>`
    this.xml = fim >= 0 ? this.xml.slice(0, fim) + rel + this.xml.slice(fim) : this.xml.replace(/\/>\s*$/, `>${rel}</Relationships>`)
    return id
  }

  save(): void {
    this.zip.file(this.path, this.xml)
  }
}

function attr(tag: string, nome: string): string | null {
  const m = tag.match(new RegExp(`\\b${nome}="([^"]*)"`))
  return m ? m[1]! : null
}

class ContentTypes {
  xml: string
  constructor(private zip: PizZip) {
    const xml = ler(zip, '[Content_Types].xml')
    if (!xml) throw new TemplateCompositionError('Pacote sem [Content_Types].xml')
    this.xml = xml
  }

  override(partName: string, contentType: string): void {
    if (this.xml.includes(`PartName="/${partName}"`)) return
    this.inserir(`<Override PartName="/${partName}" ContentType="${contentType}"/>`)
  }

  default(extension: string, contentType: string): void {
    if (new RegExp(`Extension="${extension}"`, 'i').test(this.xml)) return
    // Defaults vêm antes dos Overrides (não é exigido, mas é o que o Word gera)
    const i = this.xml.indexOf('<Override')
    const tag = `<Default Extension="${extension}" ContentType="${contentType}"/>`
    if (i >= 0) this.xml = this.xml.slice(0, i) + tag + this.xml.slice(i)
    else this.inserir(tag)
  }

  private inserir(tag: string): void {
    const fim = this.xml.lastIndexOf('</Types>')
    this.xml = this.xml.slice(0, fim) + tag + this.xml.slice(fim)
  }

  save(): void {
    this.zip.file('[Content_Types].xml', this.xml)
  }
}

// ─── rodapé e seção ────────────────────────────────────────────────────────

/** Rodapé "Página X de Y" com os campos PAGE e NUMPAGES. */
export function pageNumberFooterXml(): string {
  const campo = (instr: string) =>
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
    `<w:r><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r>` +
    '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
    '<w:r><w:rPr><w:noProof/></w:rPr><w:t>1</w:t></w:r>' +
    '<w:r><w:fldChar w:fldCharType="end"/></w:r>'
  const texto = (t: string) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<w:ftr xmlns:w="${NS.w}" xmlns:r="${NS.r}">` +
    '<w:p><w:pPr><w:jc w:val="right"/><w:rPr><w:sz w:val="18"/></w:rPr></w:pPr>' +
    texto('Página ') +
    campo('PAGE') +
    texto(' de ') +
    campo('NUMPAGES') +
    '</w:p></w:ftr>'
  )
}

/** sectPr padrão (A4, margens ABNT) para documentos sem um. */
const DEFAULT_SECT_PR =
  '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
  '<w:pgMar w:top="1701" w:right="1134" w:bottom="1134" w:left="1701" w:header="709" w:footer="709" w:gutter="0"/>' +
  '<w:cols w:space="708"/></w:sectPr>'

interface BodyParts {
  inicio: number // índice logo após <w:body>
  fim: number // índice de </w:body>
  sectPr: string | null // último sectPr filho direto de <w:body>
}

function localizarBody(doc: string): BodyParts {
  const abre = doc.match(/<w:body\b[^>]*>/)
  const fim = doc.lastIndexOf('</w:body>')
  if (!abre || abre.index === undefined || fim < 0) throw new TemplateCompositionError('document.xml sem <w:body>')
  const inicio = abre.index + abre[0].length
  const corpo = doc.slice(inicio, fim)
  // O sectPr final é o último filho do body: depois dele não pode haver </w:p> (senão era de um parágrafo)
  const i = corpo.lastIndexOf('<w:sectPr')
  let sectPr: string | null = null
  if (i >= 0) {
    const resto = corpo.slice(i)
    if (!resto.includes('</w:p>') && /(<\/w:sectPr>|\/>)\s*$/.test(resto)) sectPr = resto.trim()
  }
  return { inicio, fim, sectPr }
}

/** Área útil em twips (largura da página − margens esquerda e direita) do sectPr do template. */
export function larguraUtil(sectPr: string | null): number {
  if (!sectPr) return DEFAULT_TEXT_WIDTH
  const pg = Number(sectPr.match(/<w:pgSz\b[^>]*\bw:w="(\d+)"/)?.[1])
  const esq = Number(sectPr.match(/<w:pgMar\b[^>]*\bw:left="(-?\d+)"/)?.[1] ?? 0)
  const dir = Number(sectPr.match(/<w:pgMar\b[^>]*\bw:right="(-?\d+)"/)?.[1] ?? 0)
  const util = pg - esq - dir
  return pg && util > 1000 ? util : DEFAULT_TEXT_WIDTH
}

function garantirFooterReference(sectPr: string, footerRelId: string | null): string {
  if (!footerRelId || /<w:footerReference\b[^>]*w:type="default"/.test(sectPr)) return sectPr
  const ref = `<w:footerReference w:type="default" r:id="${footerRelId}"/>`
  if (/^<w:sectPr\b[^>]*\/>$/.test(sectPr)) return sectPr.replace(/\/>$/, `>${ref}</w:sectPr>`)
  // header/footerReference são os primeiros filhos do sectPr
  return sectPr.replace(/^(<w:sectPr\b[^>]*>)((?:<w:headerReference\b[^>]*\/>|<w:footerReference\b[^>]*\/>)*)/, `$1$2${ref}`)
}

function textoDoDocumento(doc: string): string {
  return doc.replace(/<[^>]+>/g, '')
}

/** O template tem o marcador `{@conteudo}` (mesmo quebrado em vários runs pelo Word)? */
export function hasContentMarker(template: Buffer): boolean {
  try {
    const zip = new PizZip(template)
    const doc = ler(zip, mainDocumentPath(zip))
    return !!doc && textoDoDocumento(doc).includes(CONTENT_MARKER)
  } catch {
    return false
  }
}

export function mainDocumentPath(zip: PizZip): string {
  const rels = new Rels(zip, '_rels/.rels')
  const main = rels.find(REL.officeDocument)
  return main ? resolverAlvo('', main.target) : 'word/document.xml'
}

// ─── composição ────────────────────────────────────────────────────────────

export class TemplateComposer {
  static async compose(input: ComposeInput): Promise<Buffer> {
    let zip: PizZip
    try {
      zip = new PizZip(input.template)
    } catch (err) {
      throw new TemplateCompositionError(`Template não é um pacote ZIP válido: ${(err as Error).message}`)
    }

    const docPath = mainDocumentPath(zip)
    const docXmlOriginal = ler(zip, docPath)
    if (!docXmlOriginal) throw new TemplateCompositionError(`Template sem ${docPath}`)
    const docRels = new Rels(zip, relsPathOf(docPath))
    const tipos = new ContentTypes(zip)
    const pasta = docPath.slice(0, docPath.lastIndexOf('/') + 1)

    // 1. Estilos
    const stylesRel = docRels.find(REL.styles)
    const stylesPath = stylesRel ? resolverAlvo(docPath, stylesRel.target) : `${pasta}styles.xml`
    zip.file(stylesPath, mergeStyles(ler(zip, stylesPath)))
    if (!stylesRel) docRels.add(REL.styles, stylesPath.slice(pasta.length))
    tipos.override(stylesPath, CONTENT_TYPE.styles)

    // 2. Numeração (troca os numIds provisórios pelos reais)
    let corpo = input.bodyXml
    if (input.lists.length) {
      const numRel = docRels.find(REL.numbering)
      const numPath = numRel ? resolverAlvo(docPath, numRel.target) : `${pasta}numbering.xml`
      const { xml, numIds } = buildNumbering(ler(zip, numPath), input.lists)
      zip.file(numPath, xml)
      if (!numRel) docRels.add(REL.numbering, numPath.slice(pasta.length))
      tipos.override(numPath, CONTENT_TYPE.numbering)
      numIds.forEach((id, i) => {
        corpo = corpo.split(numPlaceholder(i)).join(String(id))
      })
    }

    // Larguras das tabelas: fração da área útil do template (página − margens)
    corpo = resolveWidths(corpo, larguraUtil(localizarBody(docXmlOriginal).sectPr))

    // 3. Imagens (ex.: assinatura)
    for (const img of input.images ?? []) {
      const nome = `media/matia-${randomUUID()}.${img.extension === 'jpeg' ? 'jpeg' : 'png'}`
      zip.file(`${pasta}${nome}`, img.buffer)
      tipos.default(img.extension === 'jpeg' ? 'jpeg' : 'png', img.extension === 'jpeg' ? 'image/jpeg' : 'image/png')
      const id = docRels.add(REL.image, nome)
      corpo = corpo.split(img.placeholder).join(id)
    }

    // 4. Rodapé "Página X de Y" se o template não tiver rodapé
    const temRodape = /<w:footerReference\b[^>]*w:type="default"/.test(docXmlOriginal)
    let footerRelId: string | null = null
    if (!temRodape) {
      let n = 1
      while (zip.file(`${pasta}footerMatia${n}.xml`)) n++
      const footerPath = `${pasta}footerMatia${n}.xml`
      zip.file(footerPath, pageNumberFooterXml())
      tipos.override(footerPath, CONTENT_TYPE.footer)
      footerRelId = docRels.add(REL.footer, footerPath.slice(pasta.length))
    }

    docRels.save()
    tipos.save()
    garantirTitulo(zip, input.title)

    // 5. Corpo
    const comMarcador = textoDoDocumento(docXmlOriginal).includes(CONTENT_MARKER)
    let docXml = comMarcador ? renderComMarcador(zip, docPath, corpo) : null
    if (docXml === null) {
      const doc = docXmlOriginal.replace(CONTENT_MARKER, '')
      const partes = localizarBody(doc)
      const sectPr = garantirFooterReference(partes.sectPr ?? DEFAULT_SECT_PR, footerRelId)
      docXml = doc.slice(0, partes.inicio) + corpo + sectPr + doc.slice(partes.fim)
    } else {
      const partes = localizarBody(docXml)
      if (partes.sectPr) {
        const novo = garantirFooterReference(partes.sectPr, footerRelId)
        const corpoAtual = docXml.slice(partes.inicio, partes.fim)
        const i = corpoAtual.lastIndexOf(partes.sectPr)
        docXml =
          docXml.slice(0, partes.inicio) + corpoAtual.slice(0, i) + novo + corpoAtual.slice(i + partes.sectPr.length) + docXml.slice(partes.fim)
      } else {
        docXml = docXml.slice(0, partes.fim) + garantirFooterReference(DEFAULT_SECT_PR, footerRelId) + docXml.slice(partes.fim)
      }
    }
    zip.file(docPath, garantirNamespaceR(docXml))

    return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer
  }
}

/**
 * Usa o docxtemplater para trocar o parágrafo `{@conteudo}` pelo corpo.
 * Outras chaves `{...}` do timbrado ficam como estão. Devolve null se o template tiver chaves que o
 * docxtemplater não consegue interpretar — o chamador cai no modo sem marcador.
 */
function renderComMarcador(zip: PizZip, docPath: string, corpo: string): string | null {
  try {
    const doc = new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: false,
      nullGetter: (part: any) => (part.module === 'rawxml' ? '' : `{${part.value}}`),
    })
    doc.render({ conteudo: corpo })
    return ler(doc.getZip(), docPath)
  } catch {
    return null
  }
}

function garantirNamespaceR(doc: string): string {
  if (/xmlns:r="/.test(doc.slice(0, 3000))) return doc
  return doc.replace(/<w:document\b/, `<w:document xmlns:r="${NS.r}"`)
}

function garantirTitulo(zip: PizZip, titulo: string): void {
  const rels = new Rels(zip, '_rels/.rels')
  const coreRel = rels.find(REL.core)
  const corePath = coreRel ? resolverAlvo('', coreRel.target) : 'docProps/core.xml'
  const tituloXml = `<dc:title>${escapeXml(titulo)}</dc:title>`
  let core = ler(zip, corePath)
  if (core) {
    if (!/xmlns:dc="/.test(core)) core = core.replace(/<cp:coreProperties\b/, '<cp:coreProperties xmlns:dc="http://purl.org/dc/elements/1.1/"')
    core = /<dc:title\b[^>]*\/>|<dc:title\b[^>]*>[\s\S]*?<\/dc:title>/.test(core)
      ? core.replace(/<dc:title\b[^>]*\/>|<dc:title\b[^>]*>[\s\S]*?<\/dc:title>/, tituloXml)
      : core.replace(/<\/cp:coreProperties>/, `${tituloXml}</cp:coreProperties>`)
  } else {
    core =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
      'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
      'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `${tituloXml}<dc:creator>MATIA</dc:creator></cp:coreProperties>`
    rels.add(REL.core, corePath)
    rels.save()
    const tipos = new ContentTypes(zip)
    tipos.override(corePath, CONTENT_TYPE.core)
    tipos.save()
  }
  zip.file(corePath, core)
}
