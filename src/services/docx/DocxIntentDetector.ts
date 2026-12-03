/**
 * Pedido de Word/DOCX na mensagem do chat (spec 001, research.md R6). Função pura.
 *
 *  - isDocxRequest: a mensagem pede o arquivo em Word ("gera em word", "quero o docx",
 *    "documento editável").
 *  - isOnlyDocxRequest: pede SÓ o arquivo (da peça já respondida), sem pedir uma peça nova —
 *    nesse caso o backend não chama o RAG.
 *  - shouldGeneratePdf: precedência Word > PDF (FR-013): com intenção de Word, PDF só se "pdf"
 *    estiver escrito.
 */
import { LegalDocTypeDetector, normalizar } from './LegalDocTypeDetector.js'
import { PdfService } from '../PdfService.js'

const ALVO_WORD = /\b(word|docx|\.docx|ms word|documento editavel|arquivo editavel|formato editavel|versao editavel)\b/
const VERBO =
  /\b(ger[ae]\w*|baix\w*|export\w*|convert\w*|quero|queria|manda\w*|me (manda|envia|passa|da)|envi\w*|transform\w*|salv\w*|pass[ae]\w*|cri[ae]\w*|fa(ca|z|zer)|coloc\w*|preciso|poderia|pode)\b/
const EM_WORD = /\b(em|no|para|pro|formato|arquivo|documento|versao) (do |de |em )?(word|docx)\b/

export class DocxIntentDetector {
  static isDocxRequest(texto: string | null | undefined): boolean {
    if (!texto) return false
    const t = normalizar(texto)
    if (!ALVO_WORD.test(t)) return false
    return VERBO.test(t) || EM_WORD.test(t)
  }

  /**
   * Pedido só do arquivo: tem intenção de Word e NÃO pede uma peça específica nova
   * ("gera uma contestação em word" pede peça → chama o RAG e depois oferece o Word).
   */
  static isOnlyDocxRequest(texto: string | null | undefined): boolean {
    if (!this.isDocxRequest(texto)) return false
    const t = normalizar(texto!)
    const tipo = LegalDocTypeDetector.detectFromQuestion(t.replace(ALVO_WORD, ' '))
    if (tipo && tipo !== 'outro') return false
    // Mensagens longas costumam trazer um pedido novo junto
    return t.split(' ').length <= 30
  }

  static shouldGeneratePdf(texto: string | null | undefined): boolean {
    if (!texto) return false
    if (/\bpdf\b/.test(normalizar(texto))) return true
    return !this.isDocxRequest(texto) && PdfService.isPdfRequest(texto)
  }
}
