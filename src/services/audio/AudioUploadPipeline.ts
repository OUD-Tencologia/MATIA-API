import { createHash } from 'node:crypto'
import { Readable, Transform } from 'node:stream'
import { parseStream } from 'music-metadata'
import { audioMaxBytes, audioMaxDurationSeconds } from '../../config/audio.js'
import { AudioTooLongError, FileTooLargeError, UnsupportedMediaTypeError, ValidationError } from '../../errors/errors.js'
import {
  AUDIO_EXTENSION,
  AUDIO_MIME,
  AUDIO_SNIFF_BYTES,
  declaredAudioMatches,
  detectAudioType,
  type DetectedAudioType,
} from '../../utils/fileSignature.js'
import { MinioService } from '../Minioservice.js'
import { Logger } from '../../utils/logger.js'

const log = new Logger()

/** Arquivo do multipart ainda não lido (o stream é consumido uma única vez pelo pipeline). */
export interface IncomingAudioFile {
  stream: NodeJS.ReadableStream & { truncated?: boolean }
  filename: string
  declaredMime: string | undefined
}

export interface StoredAudio {
  storageKey: string
  mimeType: string
  extension: string
  sizeBytes: number
  sha256: string
  durationMs: number
}

const FORMATOS = 'Envie um áudio em ogg/opus, mp3, m4a, wav ou webm.'

/**
 * Spec 007 (research R4/R5): lê o áudio em streaming, confere o tipo pelos primeiros bytes,
 * calcula SHA-256 e tamanho no caminho até o MinIO (sem juntar o arquivo em memória) e lê a
 * duração do objeto gravado. Qualquer recusa remove o objeto: nada fica guardado.
 *
 * A chave do objeto é `users/{owner}/audios/{audioId}/original.{ext}` (nunca o nome enviado).
 */
export class AudioUploadPipeline {
  static async store(file: IncomingAudioFile, ownerId: string, audioId: string): Promise<StoredAudio> {
    const limite = audioMaxBytes()
    const iterador = (file.stream as AsyncIterable<Buffer>)[Symbol.asyncIterator]()
    const lerProximo = async () => {
      try {
        return await iterador.next()
      } catch (err) {
        if ((err as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw new FileTooLargeError(limite, 'decimal')
        throw err
      }
    }

    // 1) Início do arquivo → tipo pelo conteúdo, antes de gravar qualquer coisa
    const inicio: Buffer[] = []
    let lidos = 0
    let acabou = false
    while (lidos < AUDIO_SNIFF_BYTES) {
      const r = await lerProximo()
      if (r.done) {
        acabou = true
        break
      }
      const parte = Buffer.isBuffer(r.value) ? r.value : Buffer.from(r.value)
      inicio.push(parte)
      lidos += parte.length
    }
    const cabeca = Buffer.concat(inicio)
    if (!cabeca.length) throw new ValidationError('O arquivo enviado está vazio.')
    const tipo: DetectedAudioType | null = detectAudioType(cabeca)
    if (!tipo || !declaredAudioMatches(tipo, file.declaredMime)) {
      await drenar(iterador)
      throw new UnsupportedMediaTypeError(`Tipo de arquivo não suportado ou diferente do conteúdo. ${FORMATOS}`)
    }

    const mimeType = AUDIO_MIME[tipo]
    const extension = AUDIO_EXTENSION[tipo]
    const storageKey = `users/${ownerId}/audios/${audioId}/original.${extension}`

    // 2) Stream → hash + tamanho → MinIO
    const hash = createHash('sha256')
    let tamanho = 0
    let passou = false
    async function* corpo() {
      for (const parte of inicio) yield parte
      if (acabou) return
      while (true) {
        const r = await lerProximo()
        if (r.done) return
        yield Buffer.isBuffer(r.value) ? r.value : Buffer.from(r.value)
      }
    }
    const contador = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        tamanho += chunk.length
        if (tamanho > limite) {
          passou = true
          cb(new FileTooLargeError(limite, 'decimal'))
          return
        }
        hash.update(chunk)
        cb(null, chunk)
      },
    })
    const fluxo = Readable.from(corpo(), { objectMode: false })
    fluxo.on('error', (err) => contador.destroy(err))
    fluxo.pipe(contador)

    let gravou = false
    try {
      await MinioService.uploadStream(storageKey, contador, mimeType)
      gravou = true
      if (passou || file.stream.truncated || tamanho > limite) throw new FileTooLargeError(limite, 'decimal')

      // 3) Duração (limite de 2 h) — arquivo ilegível conta como corrompido
      const durationMs = await this.readDurationMs(storageKey, mimeType, tamanho)
      if (durationMs === null) {
        throw new UnsupportedMediaTypeError(`Não foi possível ler a duração do áudio (arquivo corrompido?). ${FORMATOS}`)
      }
      if (durationMs > audioMaxDurationSeconds() * 1000) throw new AudioTooLongError(audioMaxDurationSeconds())

      return { storageKey, mimeType, extension, sizeBytes: tamanho, sha256: hash.digest('hex'), durationMs }
    } catch (err) {
      // Recusa ou falha: não deixa o objeto no armazenamento (o putObject pode ter gravado parte)
      await MinioService.deleteObject(storageKey).catch(() => undefined)
      if (!gravou) log.warn('[AudioUploadPipeline] envio interrompido', { audioId, reason: (err as Error)?.name })
      throw err
    }
  }

  /** Duração em ms lida do objeto no MinIO; null se o arquivo não puder ser interpretado. */
  static async readDurationMs(storageKey: string, mimeType: string, size: number): Promise<number | null> {
    try {
      const { stream } = await MinioService.lerObjeto(storageKey)
      const meta = await parseStream(stream as Readable, { mimeType, size }, { duration: true, skipCovers: true })
      const segundos = meta.format.duration
      return typeof segundos === 'number' && Number.isFinite(segundos) && segundos > 0 ? Math.round(segundos * 1000) : null
    } catch {
      return null
    }
  }
}

/** Consome o resto do upload recusado, para a conexão terminar normalmente. */
async function drenar(iterador: AsyncIterator<unknown>): Promise<void> {
  try {
    while (!(await iterador.next()).done) {
      // descarta
    }
  } catch {
    // ignora: a recusa já foi decidida
  }
}
