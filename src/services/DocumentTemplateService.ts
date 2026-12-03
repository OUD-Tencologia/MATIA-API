/**
 * Templates (papel timbrado) do usuário — spec 001, US2, contracts/api.md §1.
 *  - upload:  .docx do próprio escritório, validado (DocxValidator) e guardado como está
 *  - builder: formulário guiado → .docx gerado (BuilderTemplateGenerator); editar regenera
 * Arquivos no MinIO em `users/{dono}/templates/{id}/...`. Sempre filtrado pelo dono (404).
 */
import { randomUUID } from 'node:crypto'
import { UniqueConstraintError } from 'sequelize'
import type DocumentTemplate from '../models/DocumentTemplate.js'
import { BUILDER_FONTS, BUILDER_LAYOUTS, DEFAULT_BODY_FONT, DEFAULT_HEADING_FONT } from '../models/DocumentTemplate.js'
import type { BuilderData, BuilderFont, BuilderLayout } from '../models/DocumentTemplate.js'
import { DocumentTemplateRepository } from '../repositories/DocumentTemplateRepository.js'
import { NotFoundError, TemplateNameTakenError, ValidationError } from '../errors/errors.js'
import { Logger } from '../utils/logger.js'
import { CompanyAccessGuard } from './CompanyAccessGuard.js'
import { MinioService } from './Minioservice.js'
import { BuilderTemplateGenerator, type BuilderLogo } from './docx/BuilderTemplateGenerator.js'
import { DOCX_MIME, DocxValidator } from './docx/DocxValidator.js'
import { ImageInspector } from './docx/ImageInspector.js'

const log = new Logger()
export const LOGO_MAX_BYTES = 2 * 1024 * 1024
/** Abaixo disso o logo pode sair borrado na impressão (aviso, não bloqueio). */
export const LOGO_MIN_WIDTH = 300
const NAME_MAX = 100

export interface TemplateDTO {
  id: string
  name: string
  source: 'upload' | 'builder'
  original_filename: string | null
  file_size: number
  has_content_marker: boolean
  builder_data: BuilderData | null
  logo_url: string | null
  is_default: boolean
  created_at: Date
  updated_at: Date
  /** ex.: LOGO_LOW_RESOLUTION */
  warnings?: string[]
}

export interface UploadedFile {
  buffer: Buffer
  filename: string
}

const HEX = /^#[0-9a-fA-F]{6}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function texto(v: unknown, campo: string, max: number, obrigatorio = false): string | undefined {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw new ValidationError(`Informe ${campo}.`)
    return undefined
  }
  if (typeof v !== 'string') throw new ValidationError(`${campo} inválido.`)
  const t = v.replace(/\s+/g, ' ').trim()
  if (obrigatorio && !t) throw new ValidationError(`Informe ${campo}.`)
  if (t.length > max) throw new ValidationError(`${campo} deve ter no máximo ${max} caracteres.`)
  return t || undefined
}

/** Valida e normaliza o JSON do formulário (data-model.md `builder_data`). */
export function parseBuilderData(raw: unknown): Omit<BuilderData, 'has_logo'> {
  const d = (raw ?? {}) as Record<string, unknown>
  if (!(BUILDER_LAYOUTS as readonly unknown[]).includes(d['layout'])) throw new ValidationError('Escolha um dos layouts do formulário.')
  const fonte = (campo: string, padrao: BuilderFont): BuilderFont => {
    const v = d[campo]
    if (v === undefined || v === null || v === '') return padrao
    if (!(BUILDER_FONTS as readonly unknown[]).includes(v)) throw new ValidationError('Fonte não disponível. Escolha uma das fontes da lista.')
    return v as BuilderFont
  }
  const email = texto(d['email'], 'o e-mail', 120)
  if (email && !EMAIL.test(email)) throw new ValidationError('E-mail inválido.')
  const corPrincipal = String(d['primary_color'] ?? '')
  if (!HEX.test(corPrincipal)) throw new ValidationError('Cor principal inválida (use o formato #RRGGBB).')
  return {
    layout: d['layout'] as BuilderLayout,
    office_name: texto(d['office_name'], 'o nome do escritório', 80, true)!,
    tagline: texto(d['tagline'], 'o lema', 120),
    address: texto(d['address'], 'o endereço', 200),
    phone: texto(d['phone'], 'o telefone', 30),
    email,
    website: texto(d['website'], 'o site', 100),
    primary_color: corPrincipal.toUpperCase(),
    heading_font: fonte('heading_font', DEFAULT_HEADING_FONT),
    body_font: fonte('body_font', DEFAULT_BODY_FONT),
  }
}

function nomeValido(nome: string | undefined | null): string | null {
  const t = (nome ?? '').replace(/\s+/g, ' ').trim()
  if (!t) return null
  if (t.length > NAME_MAX) throw new ValidationError(`O nome deve ter no máximo ${NAME_MAX} caracteres.`)
  return t
}

function semExtensao(arquivo: string): string {
  return arquivo.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim()
}

export class DocumentTemplateService {
  static async toDTO(t: DocumentTemplate, warnings?: string[]): Promise<TemplateDTO> {
    const d = t.get({ plain: true }) as any
    let logo_url: string | null = null
    if (d.logo_storage_key) {
      try {
        logo_url = (await MinioService.getPresignedUrl(d.logo_storage_key, 3600)).url
      } catch {
        logo_url = null
      }
    }
    return {
      id: d.id,
      name: d.name,
      source: d.source,
      original_filename: d.original_filename ?? null,
      file_size: d.file_size,
      has_content_marker: !!d.has_content_marker,
      builder_data: d.builder_data ?? null,
      logo_url,
      is_default: !!d.is_default,
      created_at: d.created_at,
      updated_at: d.updated_at,
      ...(warnings?.length ? { warnings } : {}),
    }
  }

  private static async buscar(userId: string, id: string): Promise<DocumentTemplate> {
    const t = await DocumentTemplateRepository.findByIdForOwner(id, userId)
    if (!t) throw new NotFoundError('Template', id)
    return t
  }

  /** Nome livre: o informado (409 se repetido) ou, sem nome, um derivado com sufixo " (2)". */
  private static async resolverNome(userId: string, informado: string | null, base: string, exceptId?: string): Promise<string> {
    if (informado) {
      if (await DocumentTemplateRepository.nameTaken(userId, informado, exceptId)) throw new TemplateNameTakenError(informado)
      return informado
    }
    const raiz = (base || 'Meu timbrado').slice(0, NAME_MAX - 5)
    let nome = raiz
    for (let n = 2; await DocumentTemplateRepository.nameTaken(userId, nome, exceptId); n++) nome = `${raiz} (${n})`
    return nome
  }

  private static async criar(data: Parameters<typeof DocumentTemplateRepository.create>[0]) {
    try {
      return await DocumentTemplateRepository.create(data)
    } catch (err) {
      if (err instanceof UniqueConstraintError) throw new TemplateNameTakenError(data.name)
      throw err
    }
  }

  static async list(userId: string): Promise<TemplateDTO[]> {
    const lista = await DocumentTemplateRepository.listForOwner(userId)
    return Promise.all(lista.map((t) => this.toDTO(t)))
  }

  static async upload(userId: string, file: UploadedFile, opts: { name?: string | null; is_default?: boolean }): Promise<TemplateDTO> {
    await CompanyAccessGuard.assertActive(userId)
    const { hasContentMarker } = DocxValidator.validate(file.buffer, file.filename)
    const nome = await this.resolverNome(userId, nomeValido(opts.name), semExtensao(file.filename))

    const id = randomUUID()
    const storageKey = `users/${userId}/templates/${id}/${randomUUID()}.docx`
    await MinioService.uploadObjeto(storageKey, file.buffer, DOCX_MIME)
    try {
      const t = await this.criar({
        id,
        owner_id: userId,
        name: nome,
        source: 'upload',
        storage_key: storageKey,
        original_filename: file.filename.slice(0, 255),
        file_size: file.buffer.length,
        has_content_marker: hasContentMarker,
        is_default: !!opts.is_default,
      })
      log.info('[DocumentTemplateService] Template enviado', { userId, templateId: id, size: file.buffer.length })
      return this.toDTO(t)
    } catch (err) {
      await MinioService.deleteObject(storageKey)
      throw err
    }
  }

  private static lerLogo(buffer: Buffer): { logo: BuilderLogo; warnings: string[] } {
    const info = ImageInspector.inspect(buffer, LOGO_MAX_BYTES, 'O logo')
    return { logo: { buffer, info }, warnings: info.width < LOGO_MIN_WIDTH ? ['LOGO_LOW_RESOLUTION'] : [] }
  }

  static async createFromBuilder(
    userId: string,
    input: { data: unknown; name?: string | null; is_default?: boolean; logo?: Buffer | null }
  ): Promise<TemplateDTO> {
    await CompanyAccessGuard.assertActive(userId)
    const campos = parseBuilderData(input.data)
    const lido = input.logo ? this.lerLogo(input.logo) : null
    const builder: BuilderData = { ...campos, has_logo: !!lido }
    const nome = await this.resolverNome(userId, nomeValido(input.name), campos.office_name)
    const docx = await BuilderTemplateGenerator.generate(builder, lido?.logo ?? null)

    const id = randomUUID()
    const storageKey = `users/${userId}/templates/${id}/${randomUUID()}.docx`
    const logoKey = lido ? `users/${userId}/templates/${id}/logo-${randomUUID()}.${lido.logo.info.type === 'png' ? 'png' : 'jpg'}` : null
    await MinioService.uploadObjeto(storageKey, docx, DOCX_MIME)
    if (lido && logoKey) await MinioService.uploadObjeto(logoKey, lido.logo.buffer, lido.logo.info.mime)
    try {
      const t = await this.criar({
        id,
        owner_id: userId,
        name: nome,
        source: 'builder',
        storage_key: storageKey,
        file_size: docx.length,
        builder_data: builder,
        logo_storage_key: logoKey,
        is_default: !!input.is_default,
      })
      log.info('[DocumentTemplateService] Template montado no formulário', { userId, templateId: id, layout: builder.layout })
      return this.toDTO(t, lido?.warnings)
    } catch (err) {
      await MinioService.deleteObject(storageKey)
      if (logoKey) await MinioService.deleteObject(logoKey)
      throw err
    }
  }

  /** Renomear (qualquer template); para `builder`, também editar campos e logo (regenera o .docx). */
  static async update(
    userId: string,
    id: string,
    input: { name?: string | null; data?: unknown; logo?: Buffer | null; remove_logo?: boolean }
  ): Promise<TemplateDTO> {
    await CompanyAccessGuard.assertActive(userId)
    const t = await this.buscar(userId, id)
    const mudancas: Record<string, unknown> = {}
    let warnings: string[] = []

    const nome = nomeValido(input.name)
    if (nome && nome !== t.get('name')) mudancas['name'] = await this.resolverNome(userId, nome, nome, id)

    const editaLayout = input.data !== undefined || input.logo || input.remove_logo
    const removerDepois: string[] = []
    if (editaLayout) {
      if (t.get('source') !== 'builder') throw new ValidationError('Template enviado só pode ser renomeado. Para trocar o arquivo, envie um novo.')
      const atual = t.get('builder_data') as BuilderData
      const campos = input.data !== undefined ? parseBuilderData(input.data) : atual
      const logoAtualKey = t.get('logo_storage_key') as string | null

      let logo: BuilderLogo | null = null
      let logoKey = logoAtualKey
      if (input.logo) {
        const lido = this.lerLogo(input.logo)
        logo = lido.logo
        warnings = lido.warnings
        logoKey = `users/${userId}/templates/${id}/logo-${randomUUID()}.${logo.info.type === 'png' ? 'png' : 'jpg'}`
        await MinioService.uploadObjeto(logoKey, logo.buffer, logo.info.mime)
        if (logoAtualKey) removerDepois.push(logoAtualKey)
      } else if (input.remove_logo) {
        logoKey = null
        if (logoAtualKey) removerDepois.push(logoAtualKey)
      } else if (logoAtualKey) {
        const buffer = await MinioService.lerBuffer(logoAtualKey)
        logo = { buffer, info: ImageInspector.inspect(buffer, LOGO_MAX_BYTES, 'O logo') }
      }

      const builder: BuilderData = { ...campos, has_logo: !!logo }
      const docx = await BuilderTemplateGenerator.generate(builder, logo)
      const storageKey = `users/${userId}/templates/${id}/${randomUUID()}.docx`
      await MinioService.uploadObjeto(storageKey, docx, DOCX_MIME)
      removerDepois.push(t.get('storage_key') as string)
      Object.assign(mudancas, { builder_data: builder, storage_key: storageKey, file_size: docx.length, logo_storage_key: logoKey })
    }

    if (Object.keys(mudancas).length) {
      try {
        await t.update(mudancas)
      } catch (err) {
        if (err instanceof UniqueConstraintError) throw new TemplateNameTakenError(String(mudancas['name'] ?? ''))
        throw err
      }
      // Arquivos antigos só saem depois que o registro aponta para os novos
      await Promise.all(removerDepois.map((k) => MinioService.deleteObject(k)))
    }
    return this.toDTO(t, warnings)
  }

  static async setDefault(userId: string, id: string): Promise<TemplateDTO> {
    await CompanyAccessGuard.assertActive(userId)
    const t = await this.buscar(userId, id)
    await DocumentTemplateRepository.setDefault(t)
    return this.toDTO(t)
  }

  /** Cópia com nome "{nome} (cópia)" e arquivos próprios; nunca vira padrão. */
  static async duplicate(userId: string, id: string): Promise<TemplateDTO> {
    await CompanyAccessGuard.assertActive(userId)
    const t = await this.buscar(userId, id)
    const d = t.get({ plain: true }) as any
    const nome = await this.resolverNome(userId, null, `${d.name} (cópia)`)
    const novoId = randomUUID()
    const storageKey = `users/${userId}/templates/${novoId}/${randomUUID()}.docx`
    await MinioService.uploadObjeto(storageKey, await MinioService.lerBuffer(d.storage_key), DOCX_MIME)
    let logoKey: string | null = null
    if (d.logo_storage_key) {
      logoKey = `users/${userId}/templates/${novoId}/${d.logo_storage_key.split('/').pop()}`
      const buffer = await MinioService.lerBuffer(d.logo_storage_key)
      await MinioService.uploadObjeto(logoKey, buffer, logoKey.endsWith('.png') ? 'image/png' : 'image/jpeg')
    }
    const copia = await this.criar({
      id: novoId,
      owner_id: userId,
      name: nome,
      source: d.source,
      storage_key: storageKey,
      original_filename: d.original_filename ?? null,
      file_size: d.file_size,
      has_content_marker: !!d.has_content_marker,
      builder_data: d.builder_data ?? null,
      logo_storage_key: logoKey,
      is_default: false,
    })
    return this.toDTO(copia)
  }

  static async fileUrl(userId: string, id: string) {
    const t = await this.buscar(userId, id)
    const nome = `${String(t.get('name')).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'template'}.docx`
    return MinioService.getPresignedUrl(t.get('storage_key') as string, 900, nome)
  }

  /** Exclui o registro e os arquivos. Documentos já gerados ficam (template_id vira null). */
  static async remove(userId: string, id: string): Promise<void> {
    await CompanyAccessGuard.assertActive(userId)
    const t = await this.buscar(userId, id)
    const chaves = [t.get('storage_key'), t.get('logo_storage_key')].filter(Boolean) as string[]
    await t.destroy()
    await MinioService.deletePrefix(`users/${userId}/templates/${id}/`)
    await Promise.all(chaves.map((k) => MinioService.deleteObject(k)))
  }
}
