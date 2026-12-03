/**
 * Fecho da peça: local/data, fecho preferido e bloco de assinatura (spec 001, research.md R8/R9).
 *
 *  1. Acha a linha de local/data nas últimas linhas ("Local, data.", "[Cidade], [data]",
 *     "Cuiabá, 10 de março de 2025.") e troca por "{cidade}, {data de hoje por extenso}." — ou só a
 *     data quando não há cidade (FR-009).
 *  2. Depois dela, remove a assinatura genérica que a IA escreve ("[Nome do Advogado]", "OAB nº ___",
 *     "Advogado(a)", nome em maiúsculas).
 *  3. Sem fecho ("Termos em que, pede deferimento.") e com fecho preferido do usuário: insere antes da data.
 *  4. Sem linha de data: insere uma no fim (antes da assinatura).
 *  5. O bloco de assinatura (imagem opcional, nome, "Qualificação - OAB nº X/UF") é montado em XML
 *     por `renderClosingXml`, depois do corpo.
 */
import { MATIA_STYLE_IDS as S } from './OoxmlStyles.js'
import { escapeXml, paragraphXml, runXml } from './MarkdownToOoxml.js'

export interface SignatureBlock {
  displayName: string
  /** "Advogada - OAB nº 0215876/SP" */
  formattedLine: string
  image?: { placeholder: string; widthEmu: number; heightEmu: number } | null
}

export interface ClosingOptions {
  city?: string | null
  closingText?: string | null
  signature?: SignatureBlock | null
  date?: Date
  timeZone?: string
  /** Insere a linha de data quando a peça não tem (padrão: true) */
  insertDateIfMissing?: boolean
}

export interface ClosingResult {
  /** Markdown do corpo, até antes da linha de data */
  bodyMarkdown: string
  /** Fecho preferido a inserir no fim do corpo (null se a peça já tem fecho ou o usuário não tem) */
  closingText: string | null
  /** Linha final de local/data, ou null quando não deve haver */
  dateLine: string | null
  signature: SignatureBlock | null
  /** Conteúdo útil que vinha depois da assinatura (ex.: rol de testemunhas) */
  tailMarkdown: string
}

/** "3 de dezembro de 2026" no fuso configurado (APP_TIMEZONE). */
export function dataPorExtenso(data = new Date(), timeZone = process.env['APP_TIMEZONE'] || 'America/Cuiaba'): string {
  return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone }).format(data)
}

function normalizar(linha: string): string {
  return linha
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[*_`#>]/g, '')
    .replace(/[[\](){}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const MESES = 'janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro'

/** Linha de local/data (placeholder ou data já escrita). Devolve a cidade "real", se houver. */
export function matchDateLine(linha: string): { city: string | null } | null {
  const t = normalizar(linha)
  if (!t || t.length > 90) return null
  if (/^(local|cidade|municipio|comarca)\s*(,|e|\/|-)\s*(data|dia)\b/.test(t)) return { city: null }
  if (/^(local e data|data e local|local\/data)\.?$/.test(t)) return { city: null }
  const m = t.match(
    new RegExp(
      `^([a-z][a-z\\s'.\\-/]{1,50}?),\\s*(\\d{1,2}|dia|xx|_+)\\s*(o|º)?\\s*de\\s*(${MESES}|mes|xx+|_+)\\s*de\\s*(\\d{4}|ano|xxxx|_+)\\.?$`
    )
  )
  if (m) {
    const cidadeNorm = m[1]!.trim()
    if (/^(local|cidade|municipio|comarca)$/.test(cidadeNorm)) return { city: null }
    // Recupera a cidade com acentos e maiúsculas do texto original
    const original = linha.replace(/[*_`[\](){}]/g, '').split(',')[0]!.trim()
    return { city: original || null }
  }
  if (/^(local|cidade)?\s*,?\s*data\.?$/.test(t) && t.includes('data')) return { city: null }
  return null
}

const FECHO = /\b(termos em que|nestes termos|neste termos|nesses termos|pede(-se)? (e espera )?deferimento|pede(-se)? juntada)\b/

/** Linhas de assinatura genérica escritas pela IA, que dão lugar à assinatura do usuário. */
export function isGenericSignatureLine(linha: string): boolean {
  const original = linha.trim()
  if (!original) return true
  if (/\[[^\]]*\]/.test(original)) return true // [Nome do Advogado], [OAB/UF]
  if (/_{3,}|\.{6,}|-{6,}/.test(original)) return true // ________
  const t = normalizar(original)
  // A normalização tira os parênteses: "Advogado(a)" vira "advogadoa"
  if (/^(assinatura|assinado eletronicamente|advogad(o|a|oa|os|as)|procurador(a)?|o advogado|a advogada|p\.?\s*p\.?)\.?$/.test(t))
    return true
  if (/\boab\b/.test(t) && !/\d{2,}/.test(t)) return true // "OAB nº" sem número
  if (/\boab\b/.test(t) && /\b(x{2,}|0{4,}|numero|n\.?º?\s*$)/.test(t)) return true
  if (/^(advogad[oa]|procurador[a]?)\s*[-–]\s*oab\b/.test(t)) return true
  // Nome curto todo em maiúsculas (ex.: "FULANO DE TAL", "NOME DO ADVOGADO")
  const semMarcas = original.replace(/[*_`]/g, '').trim()
  if (semMarcas.length <= 60 && !/\d/.test(semMarcas) && /[A-ZÀ-Ú]{3}/.test(semMarcas) && semMarcas === semMarcas.toUpperCase())
    return true
  return false
}

export class ClosingProcessor {
  static process(markdown: string, options: ClosingOptions = {}): ClosingResult {
    const linhas = (markdown ?? '').replace(/\r\n/g, '\n').split('\n')
    const data = dataPorExtenso(options.date, options.timeZone)
    const cidadeUsuario = options.city?.trim() || null

    // 1. Linha de local/data nas últimas 25 linhas não vazias
    let indiceData = -1
    let cidadeDaPeca: string | null = null
    let vistas = 0
    for (let i = linhas.length - 1; i >= 0 && vistas < 25; i--) {
      if (!linhas[i]!.trim()) continue
      vistas++
      const m = matchDateLine(linhas[i]!)
      if (m) {
        indiceData = i
        cidadeDaPeca = m.city
        break
      }
    }

    const antes = indiceData >= 0 ? linhas.slice(0, indiceData) : linhas
    const depois = indiceData >= 0 ? linhas.slice(indiceData + 1) : []

    // 2. Depois da data: fecho "perdido" volta para o corpo; assinatura genérica sai; o resto é cauda
    const corpo = [...antes]
    const cauda: string[] = []
    let naAssinatura = true
    for (const linha of depois) {
      if (naAssinatura && FECHO.test(normalizar(linha))) {
        corpo.push('', linha)
        continue
      }
      if (naAssinatura && isGenericSignatureLine(linha)) continue
      naAssinatura = false
      cauda.push(linha)
    }

    // Sem data encontrada: remove a assinatura genérica do fim do texto
    // (no máximo 4 linhas com texto, para não comer conteúdo legítimo)
    if (indiceData < 0) {
      let removidas = 0
      while (corpo.length && removidas <= 4) {
        const ultima = corpo[corpo.length - 1]!
        if (!ultima.trim()) {
          corpo.pop()
          continue
        }
        if (FECHO.test(normalizar(ultima)) || !isGenericSignatureLine(ultima)) break
        corpo.pop()
        removidas++
      }
    }

    // 3. Fecho preferido, se a peça não tiver
    const textoCorpo = normalizar(corpo.join(' '))
    const closingText = options.closingText?.trim() && !FECHO.test(textoCorpo) ? options.closingText.trim() : null

    // 4. Linha de data
    const cidade = cidadeUsuario ?? cidadeDaPeca
    const insereData = indiceData >= 0 || options.insertDateIfMissing !== false
    const dateLine = insereData ? (cidade ? `${cidade}, ${data}.` : `${data.charAt(0).toUpperCase()}${data.slice(1)}.`) : null

    return {
      bodyMarkdown: corpo.join('\n').replace(/\s+$/, ''),
      closingText,
      dateLine,
      signature: options.signature ?? null,
      tailMarkdown: cauda.join('\n').trim(),
    }
  }
}

/** Imagem inline (assinatura escaneada) — DrawingML mínimo aceito por Word e LibreOffice.
 *  `id` alto para não colidir com os docPr do timbrado (Word reclama de ids repetidos). */
export function inlineImageXml(relIdPlaceholder: string, cx: number, cy: number, id = 4242, nome = 'Assinatura'): string {
  return (
    '<w:r><w:drawing>' +
    `<wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${id}" name="${escapeXml(nome)}"/>` +
    '<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    `<pic:nvPicPr><pic:cNvPr id="${id}" name="${escapeXml(nome)}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relIdPlaceholder}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'
  )
}

/** XML do fecho: fecho preferido, linha de data e bloco de assinatura. */
export function renderClosingXml(r: Pick<ClosingResult, 'closingText' | 'dateLine' | 'signature'>): string {
  let xml = ''
  if (r.closingText) xml += paragraphXml(runXml(r.closingText), { style: S.body })
  if (r.dateLine) {
    xml += paragraphXml('', { style: S.body, noFirstLineIndent: true })
    xml += paragraphXml(runXml(r.dateLine), { style: S.signature })
  }
  if (r.signature) {
    const s = r.signature
    xml += paragraphXml('', { style: S.signature })
    xml += s.image
      ? paragraphXml(inlineImageXml(s.image.placeholder, s.image.widthEmu, s.image.heightEmu), { style: S.signature })
      : paragraphXml('', { style: S.signature })
    xml += paragraphXml(runXml(s.displayName, { bold: true }), { style: S.signature })
    xml += paragraphXml(runXml(s.formattedLine), { style: S.signature })
  }
  return xml
}
