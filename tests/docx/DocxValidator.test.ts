import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DocxValidator, TEMPLATE_MAX_BYTES } from '../../src/services/docx/DocxValidator.js'
import { ImageInspector } from '../../src/services/docx/ImageInspector.js'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures')
const docx = (n: string) => readFileSync(path.join(dir, 'docx', n))
const img = (n: string) => readFileSync(path.join(dir, 'images', n))

const codigo = (fn: () => unknown) => {
  try {
    fn()
  } catch (e) {
    return (e as { code?: string; statusCode?: number }).code
  }
  return 'ok'
}

describe('DocxValidator', () => {
  it('aceita .docx válido e detecta o marcador mesmo quebrado em runs', () => {
    expect(DocxValidator.validate(docx('letterhead.docx'), 'timbrado.docx')).toEqual({ hasContentMarker: false })
    expect(DocxValidator.validate(docx('letterhead-marker.docx'), 'marcador.docx')).toEqual({ hasContentMarker: true })
  })

  it.each([
    ['legacy.doc', 'antigo.docx', 'TEMPLATE_PROTECTED'],
    ['protected.docx', 'protegido.docx', 'TEMPLATE_PROTECTED'],
    ['macro.docm', 'macro.docm', 'TEMPLATE_MACRO_NOT_ALLOWED'],
    ['macro.docm', 'renomeado.docx', 'TEMPLATE_MACRO_NOT_ALLOWED'],
    ['corrupted.docx', 'quebrado.docx', 'TEMPLATE_CORRUPTED'],
    ['not-word.docx', 'zip.docx', 'TEMPLATE_INVALID_FORMAT'],
    ['letterhead.docx', 'planilha.xlsx', 'TEMPLATE_INVALID_FORMAT'],
  ])('%s enviado como %s → %s', (fixture, nome, esperado) => {
    expect(codigo(() => DocxValidator.validate(docx(fixture), nome))).toBe(esperado)
  })

  it('arquivo de texto qualquer → formato inválido; acima de 10 MB → 413', () => {
    expect(codigo(() => DocxValidator.validate(Buffer.from('ola'), 'x.docx'))).toBe('TEMPLATE_INVALID_FORMAT')
    expect(codigo(() => DocxValidator.validate(Buffer.alloc(TEMPLATE_MAX_BYTES + 1), 'x.docx'))).toBe('FILE_TOO_LARGE')
  })
})

describe('ImageInspector', () => {
  it('lê PNG pelo conteúdo, com dimensões', () => {
    expect(ImageInspector.inspect(img('logo.png'), 2e6)).toMatchObject({ type: 'png', width: 320, mime: 'image/png' })
  })

  it('lê dimensões de JPEG (marcador SOF)', () => {
    // JPEG mínimo: SOI + SOF0 (altura 50, largura 80) + EOI
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x32, 0x00, 0x50, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9])
    expect(ImageInspector.inspect(jpeg, 1e6)).toMatchObject({ type: 'jpeg', width: 80, height: 50 })
  })

  it('rejeita outros formatos (415) e arquivos grandes (413)', () => {
    expect(codigo(() => ImageInspector.inspect(Buffer.from('<svg/>'), 1e6))).toBe('UNSUPPORTED_MEDIA_TYPE')
    expect(codigo(() => ImageInspector.inspect(img('logo.png'), 10))).toBe('FILE_TOO_LARGE')
  })

  it('heurística de fundo: branco/transparente ok, colorido não', () => {
    const ok = img('signature.png')
    const colorido = img('signature-colored.png')
    expect(ImageInspector.hasLightBackground(ok, ImageInspector.inspect(ok, 1e6))).toBe(true)
    expect(ImageInspector.hasLightBackground(colorido, ImageInspector.inspect(colorido, 1e6))).toBe(false)
  })
})
