/**
 * Validação de templates .docx enviados (spec 001, research.md R5).
 * Aceita só .docx ≤ 10 MB, ZIP válido com word/document.xml. Rejeita .doc antigo e docx
 * protegido por senha (ambos OLE/CFB), macros (.docm) e arquivos corrompidos.
 */
import PizZip from 'pizzip'
import {
  FileTooLargeError,
  TemplateCorruptedError,
  TemplateInvalidFormatError,
  TemplateMacroNotAllowedError,
  TemplateProtectedError,
} from '../../errors/errors.js'
import { CONTENT_MARKER, mainDocumentPath } from './TemplateComposer.js'

export const TEMPLATE_MAX_BYTES = 10 * 1024 * 1024
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

const ZIP = [0x50, 0x4b, 0x03, 0x04]
const CFB = [0xd0, 0xcf, 0x11, 0xe0]

function comeca(buffer: Buffer, assinatura: number[]): boolean {
  return assinatura.every((b, i) => buffer[i] === b)
}

/** Texto do documento sem as tags XML (o Word quebra o marcador em vários runs). */
function textoSemTags(xml: string): string {
  return xml.replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, '')
}

export interface DocxValidation {
  hasContentMarker: boolean
}

export class DocxValidator {
  static validate(buffer: Buffer, filename?: string | null): DocxValidation {
    if (buffer.length > TEMPLATE_MAX_BYTES) throw new FileTooLargeError(TEMPLATE_MAX_BYTES)
    if (comeca(buffer, CFB)) throw new TemplateProtectedError()
    const ext = filename?.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]
    if (ext === 'docm' || ext === 'dotm') throw new TemplateMacroNotAllowedError()
    if (ext && ext !== 'docx') throw new TemplateInvalidFormatError()
    if (!comeca(buffer, ZIP)) throw new TemplateInvalidFormatError()

    let zip: PizZip
    try {
      zip = new PizZip(buffer)
    } catch {
      throw new TemplateCorruptedError()
    }

    const contentTypes = zip.file('[Content_Types].xml')?.asText()
    if (!contentTypes) throw new TemplateInvalidFormatError()
    if (/macroEnabled/i.test(contentTypes) || zip.file(/vbaProject\.bin$/i).length) throw new TemplateMacroNotAllowedError()

    let principal: string
    try {
      principal = mainDocumentPath(zip)
    } catch {
      throw new TemplateInvalidFormatError()
    }
    const documento = zip.file(principal)
    if (!documento) throw new TemplateInvalidFormatError()
    let xml: string
    try {
      xml = documento.asText()
    } catch {
      throw new TemplateCorruptedError()
    }
    if (!/<w:body[\s>]/.test(xml)) throw new TemplateCorruptedError()

    return { hasContentMarker: textoSemTags(xml).includes(CONTENT_MARKER) }
  }
}
