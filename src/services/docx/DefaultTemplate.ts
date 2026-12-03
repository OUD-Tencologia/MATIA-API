/**
 * "Modelo MATIA": template usado quando o usuário não tem papel timbrado (spec 001, FR-010).
 * A4, margens ABNT (sup./esq. 3 cm, inf./dir. 2 cm), Arial 12, rodapé "Página X de Y".
 * Gerado uma vez com a lib `docx` e mantido em memória.
 */
import { AlignmentType, Document, Footer, Packer, PageNumber, Paragraph, TextRun } from 'docx'

export const DEFAULT_TEMPLATE_NAME = 'Modelo MATIA'

/** Rodapé "Página X de Y" (campos PAGE e NUMPAGES), reutilizado pelos layouts do formulário guiado. */
export function pageNumberFooter(fontSize = 18): Footer {
  return new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        children: [
          new TextRun({ children: ['Página ', PageNumber.CURRENT, ' de ', PageNumber.TOTAL_PAGES], size: fontSize, color: '666666' }),
        ],
      }),
    ],
  })
}

/** Margens ABNT em twips (3 cm = 1701, 2 cm = 1134; valores exatos — a conversão da lib arredonda). */
export const ABNT_MARGINS = { top: 1701, left: 1701, bottom: 1134, right: 1134 }

/** A4 em twips. */
export const A4 = { width: 11906, height: 16838 }

let cache: Promise<Buffer> | null = null

export function getDefaultTemplate(): Promise<Buffer> {
  cache ??= Packer.toBuffer(
    new Document({
      creator: 'MATIA',
      styles: {
        default: {
          document: { run: { font: 'Arial', size: 24 } },
        },
      },
      sections: [
        {
          properties: {
            page: {
              size: A4,
              margin: { ...ABNT_MARGINS, header: 709, footer: 709 },
            },
          },
          footers: { default: pageNumberFooter() },
          children: [new Paragraph('')],
        },
      ],
    })
  ).catch((err) => {
    cache = null
    throw err
  })
  return cache
}
