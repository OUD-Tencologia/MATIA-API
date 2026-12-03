/**
 * Gera as fixtures de DOCX e imagens usadas nos testes da spec 001.
 *   npx tsx tests/fixtures/generate-fixtures.ts
 * Os arquivos gerados são versionados; rode de novo só se mudar algo aqui.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  Document,
  Footer,
  Header,
  HorizontalPositionRelativeFrom,
  ImageRun,
  Packer,
  Paragraph,
  TextRun,
  TextWrappingType,
  VerticalPositionRelativeFrom,
} from 'docx'
import PizZip from 'pizzip'
import { PNG } from 'pngjs'

const dir = path.dirname(fileURLToPath(import.meta.url))
const docxDir = path.join(dir, 'docx')
const imgDir = path.join(dir, 'images')
mkdirSync(docxDir, { recursive: true })
mkdirSync(imgDir, { recursive: true })

function png(width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number]): Buffer {
  const img = new PNG({ width, height })
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (width * y + x) << 2
      const [r, g, b, a] = pixel(x, y)
      img.data[i] = r
      img.data[i + 1] = g
      img.data[i + 2] = b
      img.data[i + 3] = a
    }
  }
  return PNG.sync.write(img)
}

// Logo: quadrado azul com borda — 320 px (acima do mínimo recomendado de 300 px)
const logo = png(320, 320, (x, y) => (x < 16 || y < 16 || x > 303 || y > 303 ? [20, 40, 90, 255] : [60, 110, 200, 255]))
// Assinatura: traço escuro em fundo branco
const signature = png(400, 120, (x, y) => (Math.abs(y - 60 - Math.round(20 * Math.sin(x / 25))) < 3 ? [10, 10, 40, 255] : [255, 255, 255, 255]))
// Assinatura com fundo colorido (deve gerar aviso IMAGE_BACKGROUND_NOT_WHITE)
const signatureColored = png(400, 120, (x, y) => (Math.abs(y - 60) < 3 ? [10, 10, 40, 255] : [230, 200, 120, 255]))
writeFileSync(path.join(imgDir, 'logo.png'), logo)
writeFileSync(path.join(imgDir, 'signature.png'), signature)
writeFileSync(path.join(imgDir, 'signature-colored.png'), signatureColored)

const header = (texto: string) =>
  new Header({ children: [new Paragraph({ children: [new TextRun({ text: texto, bold: true, size: 32 })] })] })
const footer = (texto: string) => new Footer({ children: [new Paragraph({ children: [new TextRun({ text: texto, size: 16 })] })] })

// 1. Papel timbrado comum: cabeçalho + rodapé + texto de exemplo no corpo (que deve ser descartado)
const letterhead = new Document({
  sections: [
    {
      headers: { default: header('SILVA ADVOCACIA') },
      footers: { default: footer('Rua das Flores, 100 - Centro - Florianópolis/SC - (48) 3333-0000') },
      children: [new Paragraph('TEXTO DE EXEMPLO DO TIMBRADO QUE DEVE SUMIR')],
    },
  ],
})

// 2. Com marcador {@conteudo}: o Word costuma quebrar o marcador em vários runs — simulamos isso
const withMarker = new Document({
  sections: [
    {
      headers: { default: header('AMARAL E ASSOCIADOS') },
      footers: { default: footer('amaral.adv.br') },
      children: [
        new Paragraph('ANTES DO CONTEUDO'),
        new Paragraph({ children: [new TextRun('{@con'), new TextRun({ text: 'teu', bold: true }), new TextRun('do}')] }),
        new Paragraph('DEPOIS DO CONTEUDO'),
      ],
    },
  ],
})

// 3. Faixa lateral: imagem flutuante ancorada no cabeçalho (como o layout "side_band")
const sideBand = new Document({
  sections: [
    {
      headers: {
        default: new Header({
          children: [
            new Paragraph({
              children: [
                new ImageRun({
                  type: 'png',
                  data: png(1, 1, () => [30, 60, 120, 255]),
                  transformation: { width: 170, height: 1122 },
                  floating: {
                    horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 0 },
                    verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: 0 },
                    behindDocument: true,
                    wrap: { type: TextWrappingType.NONE },
                  },
                }),
                new TextRun({ text: 'ESCRITÓRIO FAIXA', bold: true }),
              ],
            }),
          ],
        }),
      },
      children: [new Paragraph('corpo antigo')],
    },
  ],
})

// 4. Sem cabeçalho nem rodapé (template deve receber rodapé "Página X de Y")
const noFooter = new Document({ sections: [{ children: [new Paragraph('só corpo')] }] })

const [b1, b2, b3, b4] = await Promise.all([letterhead, withMarker, sideBand, noFooter].map((d) => Packer.toBuffer(d)))
writeFileSync(path.join(docxDir, 'letterhead.docx'), b1)
writeFileSync(path.join(docxDir, 'letterhead-marker.docx'), b2)
writeFileSync(path.join(docxDir, 'side-band.docx'), b3)
writeFileSync(path.join(docxDir, 'no-footer.docx'), b4)

// 5. .docm: mesmo pacote, mas com content type de macro
const macro = new PizZip(b1)
const ct = macro.file('[Content_Types].xml')!.asText()
macro.file(
  '[Content_Types].xml',
  ct.replace(
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
    'application/vnd.ms-word.document.macroEnabled.main+xml'
  )
)
macro.file('word/vbaProject.bin', Buffer.from('fake vba'))
writeFileSync(path.join(docxDir, 'macro.docm'), macro.generate({ type: 'nodebuffer' }))

// 6. Arquivos OLE/CFB: .doc antigo e .docx protegido por senha (ambos começam com D0 CF 11 E0)
const cfb = (extra: string) => Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504), Buffer.from(extra)])
writeFileSync(path.join(docxDir, 'legacy.doc'), cfb('WordDocument'))
writeFileSync(path.join(docxDir, 'protected.docx'), cfb('EncryptedPackage'))

// 7. Corrompido: começa como ZIP mas está truncado
writeFileSync(path.join(docxDir, 'corrupted.docx'), b1.subarray(0, 200))

// 8. ZIP válido que não é Word
const notWord = new PizZip()
notWord.file('hello.txt', 'oi')
writeFileSync(path.join(docxDir, 'not-word.docx'), notWord.generate({ type: 'nodebuffer' }))

console.log('Fixtures geradas em', dir)
