import type { FastifyRequest } from 'fastify'
import '@fastify/multipart'
import { FileTooLargeError, ValidationError } from '../errors/errors.js'

export interface MultipartResult {
  fields: Record<string, string>
  files: Record<string, { buffer: Buffer; filename: string; mimetype: string }>
}

/**
 * Lê um corpo multipart inteiro: campos de texto e os arquivos permitidos, cada um com seu limite.
 * Arquivo acima do limite → 413; campo de arquivo não esperado → 400.
 */
export async function readMultipart(request: FastifyRequest, limits: Record<string, number>): Promise<MultipartResult> {
  if (!request.isMultipart()) throw new ValidationError('Envie o formulário como multipart/form-data.')
  const maior = Math.max(1, ...Object.values(limits))
  const result: MultipartResult = { fields: {}, files: {} }
  for await (const part of request.parts({ limits: { fileSize: maior, fields: 20, files: Object.keys(limits).length || 1 } })) {
    if (part.type === 'file') {
      const limite = limits[part.fieldname]
      if (limite === undefined) {
        await part.toBuffer().catch(() => undefined)
        throw new ValidationError(`Campo de arquivo inesperado: ${part.fieldname}.`)
      }
      const buffer = await part.toBuffer().catch((err: { code?: string }) => {
        if (err?.code === 'FST_REQ_FILE_TOO_LARGE') throw new FileTooLargeError(limite)
        throw err
      })
      if (part.file.truncated || buffer.length > limite) throw new FileTooLargeError(limite)
      result.files[part.fieldname] = { buffer, filename: part.filename, mimetype: part.mimetype }
    } else {
      result.fields[part.fieldname] = String(part.value ?? '')
    }
  }
  return result
}

/** JSON enviado num campo de texto do multipart (ex.: `data`). */
export function parseJsonField(valor: string | undefined, campo: string): unknown {
  if (valor === undefined) return undefined
  try {
    return JSON.parse(valor)
  } catch {
    throw new ValidationError(`O campo "${campo}" deve ser um JSON válido.`)
  }
}

export function boolField(valor: string | undefined): boolean {
  return valor === 'true' || valor === '1' || valor === 'on'
}
