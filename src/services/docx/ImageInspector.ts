/**
 * Imagens enviadas (logo e assinatura): só PNG/JPG, identificados pelo conteúdo (não pela
 * extensão), com dimensões e uma heurística de fundo branco/transparente (research.md R5).
 */
import { PNG } from 'pngjs'
import { FileTooLargeError, UnsupportedMediaTypeError } from '../../errors/errors.js'

export type ImageType = 'png' | 'jpeg'

export interface ImageInfo {
  type: ImageType
  width: number
  height: number
  mime: 'image/png' | 'image/jpeg'
}

function tipo(buffer: Buffer): ImageType | null {
  if (buffer.length > 8 && buffer.readUInt32BE(0) === 0x89504e47) return 'png'
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg'
  return null
}

/** Dimensões do JPEG lendo o marcador SOF. */
function dimensoesJpeg(b: Buffer): { width: number; height: number } | null {
  let i = 2
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null
    const marcador = b[i + 1]!
    const tamanho = b.readUInt16BE(i + 2)
    if (marcador >= 0xc0 && marcador <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marcador)) {
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) }
    }
    i += 2 + tamanho
  }
  return null
}

export class ImageInspector {
  /** Valida tipo e tamanho; lança 415/413 com mensagem para o usuário. */
  static inspect(buffer: Buffer, maxBytes: number, rotulo = 'A imagem'): ImageInfo {
    if (buffer.length > maxBytes) throw new FileTooLargeError(maxBytes)
    const t = tipo(buffer)
    if (!t) throw new UnsupportedMediaTypeError(`${rotulo} deve ser PNG ou JPG.`)
    let dim: { width: number; height: number } | null = null
    if (t === 'png') {
      dim = { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
    } else {
      dim = dimensoesJpeg(buffer)
    }
    if (!dim || !dim.width || !dim.height) throw new UnsupportedMediaTypeError(`${rotulo} parece corrompida.`)
    return { type: t, ...dim, mime: t === 'png' ? 'image/png' : 'image/jpeg' }
  }

  /**
   * Fundo branco ou transparente? Olha o canto superior esquerdo (só PNG — o JPEG não tem
   * transparência e decodificá-lo exigiria outra biblioteca; nesse caso não avisa).
   */
  static hasLightBackground(buffer: Buffer, info: ImageInfo): boolean {
    if (info.type !== 'png') return true
    try {
      const png = PNG.sync.read(buffer)
      const lado = Math.max(1, Math.min(8, png.width, png.height))
      for (let y = 0; y < lado; y++) {
        for (let x = 0; x < lado; x++) {
          const i = (png.width * y + x) * 4
          const [r, g, b, a] = [png.data[i]!, png.data[i + 1]!, png.data[i + 2]!, png.data[i + 3]!]
          if (a > 32 && (r < 230 || g < 230 || b < 230)) return false
        }
      }
      return true
    } catch {
      return true
    }
  }
}
