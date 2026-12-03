/**
 * Título sugerido e nome do arquivo do documento (spec 001, research.md R7).
 *   "{Tipo} – Processo {nº CNJ}"  ou  "{Tipo} – {assunto}"  ou  "{Tipo}"
 * Nome do arquivo: slug do título (sem acento, minúsculas, hífens, máx. 80) + ".docx".
 */
import { LegalDocTypeDetector, type LegalDocType } from './LegalDocTypeDetector.js'

export const TITLE_MAX = 120
export const FILENAME_SLUG_MAX = 80

const CNJ = /\b\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}\b/

function limpar(linha: string): string {
  return linha
    .replace(/^#+\s*/, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[:.;,]+$/, '')
}

/** "AÇÃO DE COBRANÇA" → "Ação de cobrança" */
function capitalizar(texto: string): string {
  if (texto !== texto.toUpperCase()) return texto
  const minusculo = texto.toLowerCase()
  return minusculo.charAt(0).toUpperCase() + minusculo.slice(1)
}

function cortar(texto: string, max: number): string {
  if (texto.length <= max) return texto
  const corte = texto.slice(0, max - 1)
  const espaco = corte.lastIndexOf(' ')
  return `${(espaco > max * 0.6 ? corte.slice(0, espaco) : corte).trim()}…`
}

const ENDERECAMENTO = /^(excelentissim|exm|meritissim|ilustrissim|ao juizo|a vara|ao tribunal|egregio|colenda)/

function semAcento(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/** Assunto: "Ação de ..." no texto, ou o primeiro título que não seja endereçamento nem o próprio tipo. */
function assunto(resposta: string, tipo: LegalDocType | null): string | null {
  const acao = resposta.match(/\bA[ÇC][ÃA]O\s+(DE|DECLARAT[ÓO]RIA|ANULAT[ÓO]RIA|REVISIONAL|INDENIZAT[ÓO]RIA|MONIT[ÓO]RIA|CIVIL|TRABALHISTA|PENAL|POPULAR)\b[^\n,.;()]{2,70}/i)
  if (acao) {
    let trecho = limpar(acao[0])
    // "AÇÃO DE COBRANÇA em face de Beltrano" → só o trecho em maiúsculas
    const caps = trecho.match(/^[^a-zà-ú]+(?=\s+[a-zà-ú])/)
    if (caps) trecho = caps[0].trim()
    trecho = trecho.split(/\s+(?:em face d[eoa]s?|contra|movida|proposta|ajuizada)\b/i)[0]!.trim()
    return capitalizar(trecho)
  }

  const rotulo = tipo ? semAcento(LegalDocTypeDetector.label(tipo)) : null
  const linhas = resposta.split(/\r?\n/).map(limpar).filter(Boolean).slice(0, 15)
  for (const linha of linhas) {
    const t = semAcento(linha)
    if (t.length < 4 || t.length > 90) continue
    if (ENDERECAMENTO.test(t)) continue
    if (rotulo && (t === rotulo || t.replace(/[^a-z ]/g, '').trim() === rotulo)) continue
    if (LegalDocTypeDetector.detectFromAnswer(`# ${linha}`) === tipo && tipo) continue
    return capitalizar(linha)
  }
  return null
}

export class TitleSuggester {
  static suggest(input: { legalDocType: LegalDocType | null; answer: string; question?: string | null }): string {
    const resposta = input.answer ?? ''
    const tipo = input.legalDocType
    const cnj = resposta.match(CNJ)?.[0] ?? input.question?.match(CNJ)?.[0]

    if (tipo) {
      const rotulo = LegalDocTypeDetector.label(tipo)
      if (cnj) return cortar(`${rotulo} – Processo ${cnj}`, TITLE_MAX)
      const sobre = assunto(resposta, tipo)
      return cortar(sobre ? `${rotulo} – ${sobre}` : rotulo, TITLE_MAX)
    }

    // Sem tipo de peça: primeiro título ou começo do texto
    const sobre = assunto(resposta, null)
    if (sobre) return cortar(sobre, TITLE_MAX)
    const inicio = limpar(resposta.split(/\r?\n/).find((l) => l.trim()) ?? '')
    return inicio ? cortar(capitalizar(inicio), 80) : 'Documento'
  }

  /** "Contestação – Processo 0001234-56.2024.8.26.0100" → "contestacao-processo-0001234-56-2024-8-26-0100.docx" */
  static filename(titulo: string): string {
    const slug = semAcento(titulo)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, FILENAME_SLUG_MAX)
      .replace(/-+$/g, '')
    return `${slug || 'documento'}.docx`
  }

  /** Título informado pelo usuário: sem quebras de linha, aparado e no limite. */
  static normalizeTitle(titulo: string | null | undefined): string | null {
    const t = (titulo ?? '').replace(/\s+/g, ' ').trim()
    return t ? cortar(t, TITLE_MAX) : null
  }
}
