/** Abre um .docx gerado e valida que todas as partes XML são bem formadas. */
import { DOMParser } from '@xmldom/xmldom'
import PizZip from 'pizzip'

export function parseXml(xml: string, nome = 'xml'): Document {
  const erros: string[] = []
  const doc = new DOMParser({
    onError: (level: string, msg: string) => {
      if (level !== 'warning') erros.push(msg)
    },
  }).parseFromString(xml, 'text/xml')
  if (erros.length) throw new Error(`${nome} não é XML bem formado: ${erros.join('; ')}`)
  return doc as unknown as Document
}

export interface DocxInfo {
  zip: PizZip
  files: string[]
  document: string
  text: string
  read: (path: string) => string | null
}

export function inspectDocx(buffer: Buffer): DocxInfo {
  const zip = new PizZip(buffer)
  const files = Object.keys(zip.files).filter((f) => !zip.files[f]!.dir)
  for (const f of files) {
    if (f.endsWith('.xml') || f.endsWith('.rels')) parseXml(zip.file(f)!.asText(), f)
  }
  const document = zip.file('word/document.xml')!.asText()
  const text = document
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
  return { zip, files, document, text, read: (p) => zip.file(p)?.asText() ?? null }
}
