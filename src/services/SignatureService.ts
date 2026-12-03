/**
 * Assinatura do usuário — spec 001, US3, contracts/api.md §2.
 * Bloco de texto (nome, qualificação, OAB/UF, cidade, fecho preferido) + imagem opcional
 * (assinatura escaneada, PNG/JPG ≤ 1 MB) guardada no MinIO em `users/{dono}/signature/...`.
 */
import { randomUUID } from 'node:crypto'
import type UserSignature from '../models/UserSignature.js'
import { SignatureRepository } from '../repositories/SignatureRepository.js'
import { NotFoundError, SignatureInvalidOabError, ValidationError } from '../errors/errors.js'
import { Logger } from '../utils/logger.js'
import { CompanyAccessGuard } from './CompanyAccessGuard.js'
import { MinioService } from './Minioservice.js'
import { ImageInspector, type ImageInfo } from './docx/ImageInspector.js'
import { formatSignatureLine } from './signatureFormat.js'

const log = new Logger()
export const SIGNATURE_IMAGE_MAX_BYTES = 1024 * 1024
export const UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
  'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const
const OAB = /^\d{1,7}[A-Za-z]?$/

export interface SignatureDTO {
  id: string
  display_name: string
  qualification: string
  oab_number: string
  oab_uf: string
  city: string | null
  closing_text: string | null
  image_url: string | null
  formatted_line: string
  /** ex.: IMAGE_BACKGROUND_NOT_WHITE */
  warnings: string[]
}

export interface SignatureInput {
  display_name: string
  qualification: string
  oab_number: string
  oab_uf: string
  city: string | null
  closing_text: string | null
}

function texto(v: unknown, campo: string, max: number, obrigatorio: boolean): string | null {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw new ValidationError(`Informe ${campo}.`)
    return null
  }
  if (typeof v !== 'string') throw new ValidationError(`${campo} inválido.`)
  const t = v.replace(/\s+/g, ' ').trim()
  if (!t) {
    if (obrigatorio) throw new ValidationError(`Informe ${campo}.`)
    return null
  }
  if (t.length > max) throw new ValidationError(`${campo} deve ter no máximo ${max} caracteres.`)
  return t
}

/** Valida e normaliza o JSON `data` (data-model.md `user_signatures`). */
export function parseSignatureData(raw: unknown): SignatureInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ValidationError('Envie os dados da assinatura no campo "data".')
  const d = raw as Record<string, unknown>
  const oab = texto(d['oab_number'], 'o número da OAB', 10, true)!.replace(/[.\s-]/g, '')
  if (!OAB.test(oab)) throw new SignatureInvalidOabError()
  const uf = texto(d['oab_uf'], 'a UF da OAB', 2, true)!.toUpperCase()
  if (!(UFS as readonly string[]).includes(uf)) throw new ValidationError('UF da OAB inválida.', { field: 'oab_uf' })
  return {
    display_name: texto(d['display_name'], 'o nome', 120, true)!,
    qualification: texto(d['qualification'], 'a qualificação', 80, true)!,
    oab_number: oab.toUpperCase(),
    oab_uf: uf,
    city: texto(d['city'], 'a cidade', 80, false),
    closing_text: texto(d['closing_text'], 'o fecho', 200, false),
  }
}

/** Largura máxima da imagem no documento: 6 cm; altura máxima: 2,5 cm (EMU). */
const EMU_POR_PX = 9525
const MAX_W = 2_160_000
const MAX_H = 900_000

/** Tamanho da imagem no documento, mantendo a proporção. */
export function signatureImageExtent(info: Pick<ImageInfo, 'width' | 'height'>): { widthEmu: number; heightEmu: number } {
  let w = info.width * EMU_POR_PX
  let h = info.height * EMU_POR_PX
  const escala = Math.min(1, MAX_W / w, MAX_H / h)
  w = Math.round(w * escala)
  h = Math.round(h * escala)
  return { widthEmu: w, heightEmu: h }
}

export class SignatureService {
  static async toDTO(s: UserSignature, warnings: string[] = []): Promise<SignatureDTO> {
    const d = s.get({ plain: true }) as any
    let image_url: string | null = null
    if (d.image_storage_key) {
      try {
        image_url = (await MinioService.getPresignedUrl(d.image_storage_key, 3600)).url
      } catch {
        image_url = null
      }
    }
    return {
      id: d.id,
      display_name: d.display_name,
      qualification: d.qualification,
      oab_number: d.oab_number,
      oab_uf: d.oab_uf,
      city: d.city ?? null,
      closing_text: d.closing_text ?? null,
      image_url,
      formatted_line: formatSignatureLine(d),
      warnings,
    }
  }

  static async get(userId: string): Promise<SignatureDTO | null> {
    const s = await SignatureRepository.findByOwner(userId)
    return s ? this.toDTO(s) : null
  }

  /** Cria/atualiza. Com imagem nova, troca a anterior (a antiga é apagada depois de salvar). */
  static async upsert(userId: string, data: unknown, image?: Buffer | null): Promise<SignatureDTO> {
    await CompanyAccessGuard.assertActive(userId)
    const campos = parseSignatureData(data)
    const atual = await SignatureRepository.findByOwner(userId)

    const warnings: string[] = []
    let imageKey: string | null = (atual?.get('image_storage_key') as string | null) ?? null
    let novaKey: string | null = null
    if (image) {
      const info = ImageInspector.inspect(image, SIGNATURE_IMAGE_MAX_BYTES, 'A imagem da assinatura')
      if (!ImageInspector.hasLightBackground(image, info)) warnings.push('IMAGE_BACKGROUND_NOT_WHITE')
      novaKey = `users/${userId}/signature/assinatura-${randomUUID()}.${info.type === 'png' ? 'png' : 'jpg'}`
      await MinioService.uploadObjeto(novaKey, image, info.mime)
    }

    let salva: UserSignature
    try {
      salva = await SignatureRepository.upsert(userId, { ...campos, image_storage_key: novaKey ?? imageKey })
    } catch (err) {
      if (novaKey) await MinioService.deleteObject(novaKey)
      throw err
    }
    if (novaKey && imageKey) await this.apagar(imageKey)
    log.info('[SignatureService] Assinatura salva', { userId, comImagem: !!(novaKey ?? imageKey) })
    return this.toDTO(salva, warnings)
  }

  static async removeImage(userId: string): Promise<SignatureDTO> {
    await CompanyAccessGuard.assertActive(userId)
    const s = await SignatureRepository.findByOwner(userId)
    if (!s) throw new NotFoundError('Assinatura', userId)
    const key = s.get('image_storage_key') as string | null
    if (key) {
      await s.update({ image_storage_key: null })
      await this.apagar(key)
    }
    return this.toDTO(s)
  }

  static async remove(userId: string): Promise<void> {
    await CompanyAccessGuard.assertActive(userId)
    const s = await SignatureRepository.findByOwner(userId)
    if (!s) throw new NotFoundError('Assinatura', userId)
    const key = s.get('image_storage_key') as string | null
    await s.destroy()
    if (key) await this.apagar(key)
  }

  /** Imagem para a geração do DOCX (null se não tiver ou se o MinIO falhar — gera sem a imagem). */
  static async loadImage(s: UserSignature): Promise<{ buffer: Buffer; info: ImageInfo } | null> {
    const key = s.get('image_storage_key') as string | null
    if (!key) return null
    try {
      const buffer = await MinioService.lerBuffer(key)
      return { buffer, info: ImageInspector.inspect(buffer, Number.MAX_SAFE_INTEGER) }
    } catch (err) {
      log.error('[SignatureService] Falha ao ler a imagem da assinatura; o documento sai sem ela', err as Error, { key })
      return null
    }
  }

  private static async apagar(key: string): Promise<void> {
    try {
      await MinioService.deleteObject(key)
    } catch (err) {
      log.error('[SignatureService] Falha ao apagar imagem antiga', err as Error, { key })
    }
  }
}
