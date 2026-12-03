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
 *  - centered:    logo, nome e lema centralizados com linha fina embaixo; contatos centralizados
 *                  no rodapé (o mais tradicional em escritórios de advocacia).
 *  - top_band:     faixa na cor principal ocupando o topo da página (atrás do texto), com nome e
 *                  lema por cima e logo à direita.
 *  - footer_band:  topo limpo (logo pequeno + nome); faixa colorida no pé da página com os contatos.
 * Todos têm "Página X de Y" no rodapé. Nas faixas, o texto é branco ou escuro conforme o contraste
 * com a cor principal. `heading_font` vale para o timbre; `body_font` vira a fonte padrão do
 * documento (o corpo gerado herda o docDefaults do template).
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
import { DEFAULT_BODY_FONT, DEFAULT_HEADING_FONT, type BuilderData } from '../../models/DocumentTemplate.js'
import { A4, ABNT_MARGINS } from './DefaultTemplate.js'
import type { ImageInfo } from './ImageInspector.js'

export interface BuilderLogo {
  buffer: Buffer
  info: ImageInfo
}

const CINZA = '555555'

interface Fontes {
  timbre: string
  corpo: string
}

function fontes(d: BuilderData): Fontes {
  return { timbre: d.heading_font || DEFAULT_HEADING_FONT, corpo: d.body_font || DEFAULT_BODY_FONT }
}

/** Largura da faixa lateral: 4,5 cm. A4 a 96 dpi = 794 × 1123 px. */
const FAIXA_PX = 170
const FAIXA_TWIPS = 2551
const PAGINA_PX = { w: 794, h: 1123 }
const EMU_POR_PX = 9525
/** Altura das faixas superior e inferior: ≈ 2,8 cm e 2,5 cm. */
const FAIXA_TOPO_PX = 106
const FAIXA_PE_PX = 95

function cor(hex: string): string {
  return hex.replace('#', '').toUpperCase()
}

/** Texto sobre a faixa: branco em cores escuras, quase preto em cores claras (luminância WCAG). */
export function textOnColor(hex: string): 'FFFFFF' | '1A1A1A' {
  const n = parseInt(cor(hex), 16)
  const canal = (c: number) => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  const l = 0.2126 * canal((n >> 16) & 255) + 0.7152 * canal((n >> 8) & 255) + 0.0722 * canal(n & 255)
  // contraste com branco ≥ contraste com preto → branco
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? 'FFFFFF' : '1A1A1A'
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

type Alinhamento = (typeof AlignmentType)[keyof typeof AlignmentType]

function numeracao(f: Fontes, alinhamento: Alinhamento = AlignmentType.RIGHT, corTexto = '777777'): Paragraph {
  return new Paragraph({
    alignment: alinhamento,
    spacing: { before: 60 },
    children: [new TextRun({ children: ['Página ', PageNumber.CURRENT, ' de ', PageNumber.TOTAL_PAGES], size: 16, color: corTexto, font: f.corpo })],
  })
}

function imagemLogo(logo: BuilderLogo, maxW: number, maxH: number): ImageRun {
  return new ImageRun({ type: logo.info.type === 'png' ? 'png' : 'jpg', data: logo.buffer, transformation: caber(logo.info, maxW, maxH) })
}

/** Posição flutuante relativa à página (px a 96 dpi). */
function flutuante(xPx: number, yPx: number) {
  return {
    horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: Math.round(xPx * EMU_POR_PX) },
    verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: Math.round(yPx * EMU_POR_PX) },
    wrap: { type: TextWrappingType.NONE },
  }
}

/** Retângulo da cor principal atrás do texto (PNG 1×1 esticado), ancorado na página. */
function faixaCor(hex: string, xPx: number, yPx: number, wPx: number, hPx: number, nome: string): ImageRun {
  return new ImageRun({
    type: 'png',
    data: pixel(hex),
    transformation: { width: wPx, height: hPx },
    floating: { ...flutuante(xPx, yPx), behindDocument: true, zIndex: 0 },
    altText: { name: nome, description: `${nome} do timbre`, title: nome },
  })
}

function nomeRun(d: BuilderData, f: Fontes, corTexto: string, size = 32): TextRun {
  return new TextRun({ text: d.office_name, font: f.timbre, size, bold: true, color: corTexto })
}

function lemaRun(text: string, f: Fontes, corTexto = CINZA): TextRun {
  return new TextRun({ text, font: f.timbre, size: 16, smallCaps: true, characterSpacing: 30, color: corTexto })
}

function classic(d: BuilderData, logo: BuilderLogo | null): Document {
  const principal = cor(d.primary_color)
  const f = fontes(d)

  const header = new Header({
    children: [
      new Paragraph({
        children: [
          ...(logo ? [imagemLogo(logo, 180, 60), new TextRun({ text: '  ' })] : []),
          nomeRun(d, f, principal),
        ],
      }),
      // Lema numa linha própria, alinhado à direita, com a linha divisória embaixo
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: principal, space: 6 } },
        spacing: { before: 40, after: 240 },
        children: d.tagline ? [lemaRun(d.tagline, f)] : [],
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
            children: [new TextRun({ text: texto, font: f.timbre, size: 16, smallCaps: i === 0, color: CINZA })],
          })
      ),
      numeracao(f),
    ],
  })

  return documento(header, footer, f, ABNT_MARGINS.left)
}

function sideBand(d: BuilderData, logo: BuilderLogo | null): Document {
  const principal = cor(d.primary_color)
  const f = fontes(d)
  const sobreFaixa = textOnColor(d.primary_color)
  const faixa = faixaCor(d.primary_color, 0, 0, FAIXA_PX, PAGINA_PX.h, 'Faixa lateral')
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
        children: [new TextRun({ text: texto, font: f.corpo, size: 14, color: sobreFaixa })],
      })
  )

  const header = new Header({
    children: [
      new Paragraph({
        children: [faixa, ...(imgLogo ? [imgLogo] : []), nomeRun(d, f, principal)],
      }),
      ...(d.tagline
        ? [new Paragraph({ children: [lemaRun(d.tagline, f)] })]
        : []),
      new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: principal, space: 4 } }, spacing: { after: 240 }, children: [] }),
    ],
  })

  const footer = new Footer({ children: [...quadroContatos, numeracao(f)] })
  // Corpo começa depois da faixa (4,5 cm) + 1,5 cm de respiro
  return documento(header, footer, f, margemEsquerda)
}

function centered(d: BuilderData, logo: BuilderLogo | null): Document {
  const principal = cor(d.primary_color)
  const f = fontes(d)
  const header = new Header({
    children: [
      ...(logo ? [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 80 }, children: [imagemLogo(logo, 200, 64)] })] : []),
      new Paragraph({ alignment: AlignmentType.CENTER, children: [nomeRun(d, f, principal, 30)] }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: principal, space: 8 } },
        spacing: { before: 40, after: 240 },
        children: d.tagline ? [lemaRun(d.tagline, f)] : [],
      }),
    ],
  })
  const footer = new Footer({
    children: [
      ...linhaContatos(d).map(
        (texto, i) =>
          new Paragraph({
            alignment: AlignmentType.CENTER,
            border: i === 0 ? { top: { style: BorderStyle.SINGLE, size: 4, color: principal, space: 6 } } : undefined,
            children: [new TextRun({ text: texto, font: f.timbre, size: 16, color: CINZA })],
          })
      ),
      numeracao(f, AlignmentType.CENTER),
    ],
  })
  return documento(header, footer, f, ABNT_MARGINS.left)
}

function topBand(d: BuilderData, logo: BuilderLogo | null): Document {
  const f = fontes(d)
  const sobreFaixa = textOnColor(d.primary_color)
  const faixa = faixaCor(d.primary_color, 0, 0, PAGINA_PX.w, FAIXA_TOPO_PX, 'Faixa superior')
  // Logo à direita, centralizado na altura da faixa
  const imgLogo = logo
    ? (() => {
        const t = caber(logo.info, 150, FAIXA_TOPO_PX - 36)
        return new ImageRun({
          type: logo.info.type === 'png' ? 'png' : 'jpg',
          data: logo.buffer,
          transformation: t,
          floating: { ...flutuante(PAGINA_PX.w - 76 - t.width, Math.round((FAIXA_TOPO_PX - t.height) / 2)), zIndex: 1 },
          altText: { name: 'Logo', description: 'Logo do escritório', title: 'Logo' },
        })
      })()
    : null
  const header = new Header({
    children: [
      new Paragraph({ children: [faixa, ...(imgLogo ? [imgLogo] : []), nomeRun(d, f, sobreFaixa)] }),
      new Paragraph({ spacing: { after: 360 }, children: d.tagline ? [lemaRun(d.tagline, f, sobreFaixa)] : [] }),
    ],
  })
  const principal = cor(d.primary_color)
  const footer = new Footer({
    children: [
      ...linhaContatos(d).map(
        (texto, i) =>
          new Paragraph({
            border: i === 0 ? { top: { style: BorderStyle.SINGLE, size: 6, color: principal, space: 6 } } : undefined,
            children: [new TextRun({ text: texto, font: f.timbre, size: 16, color: CINZA })],
          })
      ),
      numeracao(f),
    ],
  })
  // Corpo começa abaixo da faixa (≈ 2,8 cm) + respiro: margem superior de 3,5 cm
  return documento(header, footer, f, ABNT_MARGINS.left, 1985)
}

function footerBand(d: BuilderData, logo: BuilderLogo | null): Document {
  const principal = cor(d.primary_color)
  const f = fontes(d)
  const sobreFaixa = textOnColor(d.primary_color)
  const header = new Header({
    children: [
      new Paragraph({
        spacing: { after: 40 },
        children: [...(logo ? [imagemLogo(logo, 120, 40), new TextRun({ text: '  ' })] : []), nomeRun(d, f, principal, 28)],
      }),
      new Paragraph({ spacing: { after: 240 }, children: d.tagline ? [lemaRun(d.tagline, f)] : [] }),
    ],
  })
  const faixa = faixaCor(d.primary_color, 0, PAGINA_PX.h - FAIXA_PE_PX, PAGINA_PX.w, FAIXA_PE_PX, 'Faixa inferior')
  const contatos = linhaContatos(d)
  const linhas = contatos.length ? contatos : ['']
  const footer = new Footer({
    children: [
      ...linhas.map(
        (texto, i) =>
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [...(i === 0 ? [faixa] : []), new TextRun({ text: texto, font: f.timbre, size: 16, color: sobreFaixa })],
          })
      ),
      numeracao(f, AlignmentType.CENTER, sobreFaixa),
    ],
  })
  // Corpo termina antes da faixa: margem inferior de 3 cm, rodapé a 0,8 cm da borda
  return documento(header, footer, f, ABNT_MARGINS.left, ABNT_MARGINS.top, 1701, 454)
}

function documento(
  header: Header,
  footer: Footer,
  f: Fontes,
  margemEsquerda: number,
  margemSuperior: number = ABNT_MARGINS.top,
  margemInferior: number = ABNT_MARGINS.bottom,
  distanciaRodape = 709
): Document {
  return new Document({
    creator: 'MATIA',
    styles: { default: { document: { run: { font: f.corpo, size: 24 } } } },
    sections: [
      {
        properties: {
          page: {
            size: A4,
            margin: { ...ABNT_MARGINS, top: margemSuperior, bottom: margemInferior, left: margemEsquerda, header: 709, footer: distanciaRodape },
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
    const gerar = { classic, side_band: sideBand, centered, top_band: topBand, footer_band: footerBand }[data.layout] ?? classic
    return Packer.toBuffer(gerar(data, usarLogo))
  }
}
