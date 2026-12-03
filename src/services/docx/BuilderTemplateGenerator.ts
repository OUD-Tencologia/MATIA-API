/**
 * Timbre montado pelo formulário guiado (spec 001, research.md R3): gera um .docx REAL com a lib
 * `docx`, que depois é tratado exatamente como um template enviado.
 *
 *  - classic:   cabeçalho com logo + nome (Georgia, cor principal) + lema à direita e linha
 *               divisória; rodapé com linha, endereço/telefone em versalete e site/e-mail.
 *  - side_band: faixa de cor sólida na lateral esquerda (imagem 1×1 esticada, ancorada na página,
 *               atrás do texto, no cabeçalho → repete em todas as páginas), logo sobre a faixa,
 *               contatos num quadro na base da faixa, nome e lema no topo da área branca e margem
 *               esquerda ampliada.
 * Os dois têm "Página X de Y" no rodapé.
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HorizontalPositionRelativeFrom,
  ImageRun,
  Packer,
  PageNumber,
  Paragraph,
  TextRun,
  TextWrappingType,
  VerticalPositionRelativeFrom,
} from 'docx'
import { PNG } from 'pngjs'
import type { BuilderData } from '../../models/DocumentTemplate.js'
import { A4, ABNT_MARGINS } from './DefaultTemplate.js'
import type { ImageInfo } from './ImageInspector.js'

export interface BuilderLogo {
  buffer: Buffer
  info: ImageInfo
}

const FONTE_TIMBRE = 'Georgia'
const FONTE_CORPO = 'Arial'
const CINZA = '555555'

/** Largura da faixa lateral: 4,5 cm. A4 a 96 dpi = 794 × 1123 px. */
const FAIXA_PX = 170
const FAIXA_TWIPS = 2551
const PAGINA_PX = { w: 794, h: 1123 }
const EMU_POR_PX = 9525

function cor(hex: string): string {
  return hex.replace('#', '').toUpperCase()
}

/** PNG 1×1 da cor principal (esticado vira a faixa). */
function pixel(hex: string): Buffer {
  const png = new PNG({ width: 1, height: 1 })
  const n = parseInt(cor(hex), 16)
  png.data[0] = (n >> 16) & 255
  png.data[1] = (n >> 8) & 255
  png.data[2] = n & 255
  png.data[3] = 255
  return PNG.sync.write(png)
}

/** Cabe a imagem em (maxW × maxH) mantendo a proporção. */
function caber(info: ImageInfo, maxW: number, maxH: number): { width: number; height: number } {
  const escala = Math.min(maxW / info.width, maxH / info.height, 1.5)
  return { width: Math.max(1, Math.round(info.width * escala)), height: Math.max(1, Math.round(info.height * escala)) }
}

function linhaContatos(d: BuilderData): string[] {
  const l1 = [d.address, d.phone].filter(Boolean).join('  ·  ')
  const l2 = [d.website, d.email].filter(Boolean).join('  ·  ')
  return [l1, l2].filter(Boolean)
}

function numeracao(alinhamento: (typeof AlignmentType)[keyof typeof AlignmentType] = AlignmentType.RIGHT): Paragraph {
  return new Paragraph({
    alignment: alinhamento,
    spacing: { before: 60 },
    children: [new TextRun({ children: ['Página ', PageNumber.CURRENT, ' de ', PageNumber.TOTAL_PAGES], size: 16, color: '777777', font: FONTE_CORPO })],
  })
}

function classic(d: BuilderData, logo: BuilderLogo | null): Document {
  const principal = cor(d.primary_color)

  const header = new Header({
    children: [
      new Paragraph({
        children: [
          ...(logo
            ? [
                new ImageRun({ type: logo.info.type === 'png' ? 'png' : 'jpg', data: logo.buffer, transformation: caber(logo.info, 180, 60) }),
                new TextRun({ text: '  ' }),
              ]
            : []),
          new TextRun({ text: d.office_name, font: FONTE_TIMBRE, size: 32, bold: true, color: principal }),
        ],
      }),
      // Lema numa linha própria, alinhado à direita, com a linha divisória embaixo
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: principal, space: 6 } },
        spacing: { before: 40, after: 240 },
        children: d.tagline
          ? [new TextRun({ text: d.tagline, font: FONTE_TIMBRE, size: 16, smallCaps: true, characterSpacing: 30, color: CINZA })]
          : [],
      }),
    ],
  })

  const contatos = linhaContatos(d)
  const footer = new Footer({
    children: [
      ...contatos.map(
        (texto, i) =>
          new Paragraph({
            alignment: AlignmentType.CENTER,
            border: i === 0 ? { top: { style: BorderStyle.SINGLE, size: 6, color: principal, space: 6 } } : undefined,
            children: [new TextRun({ text: texto, font: FONTE_TIMBRE, size: 16, smallCaps: i === 0, color: CINZA })],
          })
      ),
      numeracao(),
    ],
  })

  return documento(header, footer, ABNT_MARGINS.left)
}

function sideBand(d: BuilderData, logo: BuilderLogo | null): Document {
  const principal = cor(d.primary_color)
  const flutuante = (xPx: number, yPx: number) => ({
    horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: xPx * EMU_POR_PX },
    verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: yPx * EMU_POR_PX },
    wrap: { type: TextWrappingType.NONE },
  })

  const faixa = new ImageRun({
    type: 'png',
    data: pixel(d.primary_color),
    transformation: { width: FAIXA_PX, height: PAGINA_PX.h },
    floating: { ...flutuante(0, 0), behindDocument: true, zIndex: 0 },
    altText: { name: 'Faixa lateral', description: 'Faixa lateral do timbre', title: 'Faixa' },
  })
  const imgLogo = logo
    ? (() => {
        const t = caber(logo.info, FAIXA_PX - 40, 120)
        return new ImageRun({
          type: logo.info.type === 'png' ? 'png' : 'jpg',
          data: logo.buffer,
          transformation: t,
          floating: { ...flutuante(Math.round((FAIXA_PX - t.width) / 2), 48), zIndex: 1 },
          altText: { name: 'Logo', description: 'Logo do escritório', title: 'Logo' },
        })
      })()
    : null

  const contatos = [d.address, d.phone, d.email, d.website].filter(Boolean) as string[]
  // Contatos no rodapé, recuados para dentro da faixa (recuo negativo até 0,5 cm da borda da
  // página e recuo direito até a borda da faixa). Funciona igual no Word e no LibreOffice.
  const margemEsquerda = FAIXA_TWIPS + 851
  const inicio = 284
  const larguraBloco = FAIXA_TWIPS - 2 * inicio
  const quadroContatos = contatos.map(
    (texto) =>
      new Paragraph({
        indent: { left: inicio - margemEsquerda, right: A4.width - ABNT_MARGINS.right - (inicio + larguraBloco) },
        spacing: { after: 60 },
        children: [new TextRun({ text: texto, font: FONTE_CORPO, size: 14, color: 'FFFFFF' })],
      })
  )

  const header = new Header({
    children: [
      new Paragraph({
        children: [faixa, ...(imgLogo ? [imgLogo] : []), new TextRun({ text: d.office_name, font: FONTE_TIMBRE, size: 32, bold: true, color: principal })],
      }),
      ...(d.tagline
        ? [new Paragraph({ children: [new TextRun({ text: d.tagline, font: FONTE_TIMBRE, size: 16, smallCaps: true, characterSpacing: 30, color: CINZA })] })]
        : []),
      new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: principal, space: 4 } }, spacing: { after: 240 }, children: [] }),
    ],
  })

  const footer = new Footer({ children: [...quadroContatos, numeracao()] })
  // Corpo começa depois da faixa (4,5 cm) + 1,5 cm de respiro
  return documento(header, footer, margemEsquerda)
}

function documento(header: Header, footer: Footer, margemEsquerda: number): Document {
  return new Document({
    creator: 'MATIA',
    styles: { default: { document: { run: { font: FONTE_CORPO, size: 24 } } } },
    sections: [
      {
        properties: {
          page: {
            size: A4,
            margin: { ...ABNT_MARGINS, left: margemEsquerda, header: 709, footer: 709 },
          },
        },
        headers: { default: header },
        footers: { default: footer },
        children: [new Paragraph('')],
      },
    ],
  })
}

export class BuilderTemplateGenerator {
  static generate(data: BuilderData, logo: BuilderLogo | null = null): Promise<Buffer> {
    const usarLogo = data.has_logo ? logo : null
    return Packer.toBuffer(data.layout === 'side_band' ? sideBand(data, usarLogo) : classic(data, usarLogo))
  }
}
