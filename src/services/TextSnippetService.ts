/**
 * Textos prontos e atalhos de peças — spec 001, US4, contracts/api.md §3, data-model.md `text_snippets`.
 *  - Cada usuário vê os seus itens e os da plataforma (owner_id nulo).
 *  - Itens da plataforma: leitura para todos; criar/editar/excluir só SUPER-ADMIN.
 *  - Duplicar cria uma cópia pessoal (slug nulo), com " (cópia)" se o título já existir.
 * As variáveis {data}, {cidade}, {nome}, {oab} são substituídas no frontend, na inserção.
 */
import { UniqueConstraintError } from 'sequelize'
import type TextSnippet from '../models/TextSnippet.js'
import type { SnippetKind } from '../models/TextSnippet.js'
import { TextSnippetRepository, type SnippetFilter, type SnippetScope } from '../repositories/TextSnippetRepository.js'
import { ForbiddenError, NotFoundError, SnippetTitleTakenError, ValidationError } from '../errors/errors.js'
import { CompanyAccessGuard } from './CompanyAccessGuard.js'
import { LEGAL_DOC_TYPES } from './docx/LegalDocTypeDetector.js'

export const SNIPPET_LIMITS = { category: 60, title: 120, content: 20000 } as const
const KINDS: readonly SnippetKind[] = ['snippet', 'shortcut']

export interface SnippetDTO {
  id: string
  kind: SnippetKind
  category: string
  title: string
  content: string
  legal_doc_type: string | null
  is_platform: boolean
  sort_order: number
  created_at: Date
  updated_at: Date
}

export interface SnippetInput {
  kind: SnippetKind
  category: string
  title: string
  content: string
  legal_doc_type: string | null
}

function linha(v: unknown, campo: string, max: number): string {
  if (typeof v !== 'string' || !v.replace(/\s+/g, ' ').trim()) throw new ValidationError(`Informe ${campo}.`)
  const t = v.replace(/\s+/g, ' ').trim()
  if (t.length > max) throw new ValidationError(`${campo.charAt(0).toUpperCase()}${campo.slice(1)} deve ter no máximo ${max} caracteres.`)
  return t
}

/** Valida o corpo de criação/edição. Em edição (`parcial`), campos ausentes ficam como estão. */
export function parseSnippetInput(raw: unknown, atual?: SnippetInput): SnippetInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ValidationError('Corpo inválido.')
  const d = raw as Record<string, unknown>
  const pega = <K extends keyof SnippetInput>(k: K): unknown => (d[k] === undefined && atual ? atual[k] : d[k])

  const kind = pega('kind')
  if (!KINDS.includes(kind as SnippetKind)) throw new ValidationError('Tipo inválido: use "snippet" (texto pronto) ou "shortcut" (atalho de peça).')
  const conteudo = pega('content')
  if (typeof conteudo !== 'string' || !conteudo.trim()) throw new ValidationError('Informe o conteúdo.')
  const content = conteudo.replace(/\r\n/g, '\n').replace(/\s+$/, '')
  if (content.length > SNIPPET_LIMITS.content) throw new ValidationError(`O conteúdo deve ter no máximo ${SNIPPET_LIMITS.content.toLocaleString('pt-BR')} caracteres.`)

  let legal = pega('legal_doc_type')
  if (legal === '' || legal === undefined) legal = null
  if (legal !== null && !(LEGAL_DOC_TYPES as readonly unknown[]).includes(legal)) throw new ValidationError('Tipo de peça inválido.')

  return {
    kind: kind as SnippetKind,
    category: linha(pega('category'), 'a categoria', SNIPPET_LIMITS.category),
    title: linha(pega('title'), 'o título', SNIPPET_LIMITS.title),
    content,
    // Tipo de peça só faz sentido em atalhos
    legal_doc_type: kind === 'shortcut' ? ((legal as string | null) ?? null) : null,
  }
}

export class TextSnippetService {
  static toDTO(s: TextSnippet): SnippetDTO {
    const d = s.get({ plain: true }) as any
    return {
      id: d.id,
      kind: d.kind,
      category: d.category,
      title: d.title,
      content: d.content,
      legal_doc_type: d.legal_doc_type ?? null,
      is_platform: d.owner_id === null,
      sort_order: d.sort_order ?? 0,
      created_at: d.created_at,
      updated_at: d.updated_at,
    }
  }

  static async list(userId: string, filtro: SnippetFilter): Promise<SnippetDTO[]> {
    return (await TextSnippetRepository.list(userId, filtro)).map((s) => this.toDTO(s))
  }

  static categories(userId: string): Promise<string[]> {
    return TextSnippetRepository.categories(userId)
  }

  private static async garantirTitulo(dono: string | null, kind: SnippetKind, title: string, exceptId?: string): Promise<void> {
    if (await TextSnippetRepository.titleTaken(dono, kind, title, exceptId)) throw new SnippetTitleTakenError(title)
  }

  private static async salvar<T>(op: () => Promise<T>, title: string): Promise<T> {
    try {
      return await op()
    } catch (err) {
      if (err instanceof UniqueConstraintError) throw new SnippetTitleTakenError(title)
      throw err
    }
  }

  static async create(userId: string, raw: unknown, scope: unknown = 'mine'): Promise<SnippetDTO> {
    const acesso = await CompanyAccessGuard.assertActive(userId)
    if (scope !== 'mine' && scope !== 'platform') throw new ValidationError('scope deve ser "mine" ou "platform".')
    if (scope === 'platform' && acesso.role !== 'SUPER-ADMIN') throw new ForbiddenError('Só o SUPER-ADMIN mantém os textos da plataforma.')
    const dados = parseSnippetInput(raw)
    const dono = scope === 'platform' ? null : userId
    await this.garantirTitulo(dono, dados.kind, dados.title)
    const s = await this.salvar(() => TextSnippetRepository.create({ ...dados, owner_id: dono }), dados.title)
    return this.toDTO(s)
  }

  /** Item que o usuário pode alterar: o dele, ou da plataforma se for SUPER-ADMIN. */
  private static async editavel(userId: string, id: string): Promise<TextSnippet> {
    const acesso = await CompanyAccessGuard.assertActive(userId)
    const s = await TextSnippetRepository.findVisible(id, userId)
    if (!s) throw new NotFoundError('Texto pronto', id)
    if (s.get('owner_id') === null && acesso.role !== 'SUPER-ADMIN') {
      throw new ForbiddenError('Itens da plataforma não podem ser alterados. Duplique para ter uma cópia sua.')
    }
    return s
  }

  static async update(userId: string, id: string, raw: unknown): Promise<SnippetDTO> {
    const s = await this.editavel(userId, id)
    const atual = this.toDTO(s)
    const dados = parseSnippetInput(raw, atual)
    const dono = s.get('owner_id') as string | null
    await this.garantirTitulo(dono, dados.kind, dados.title, id)
    await this.salvar(() => s.update(dados), dados.title)
    return this.toDTO(s)
  }

  static async duplicate(userId: string, id: string): Promise<SnippetDTO> {
    await CompanyAccessGuard.assertActive(userId)
    const origem = await TextSnippetRepository.findVisible(id, userId)
    if (!origem) throw new NotFoundError('Texto pronto', id)
    const o = this.toDTO(origem)
    let titulo = o.title
    for (let n = 1; await TextSnippetRepository.titleTaken(userId, o.kind, titulo); n++) {
      const sufixo = n === 1 ? ' (cópia)' : ` (cópia ${n})`
      titulo = `${o.title.slice(0, SNIPPET_LIMITS.title - sufixo.length)}${sufixo}`
    }
    const s = await this.salvar(
      () =>
        TextSnippetRepository.create({
          owner_id: userId,
          kind: o.kind,
          category: o.category,
          title: titulo,
          content: o.content,
          legal_doc_type: o.legal_doc_type,
          sort_order: o.sort_order,
          slug: null,
        }),
      titulo
    )
    return this.toDTO(s)
  }

  static async remove(userId: string, id: string): Promise<void> {
    const s = await this.editavel(userId, id)
    await s.destroy()
  }
}

export function parseScope(v: unknown): SnippetScope {
  if (v === undefined || v === '' || v === 'all') return 'all'
  if (v === 'mine' || v === 'platform') return v
  throw new ValidationError('scope deve ser all, mine ou platform.')
}
