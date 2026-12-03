import { Op, col, fn, where as sqlWhere, type WhereOptions } from 'sequelize'
import TextSnippet, { type SnippetKind, type TextSnippetCreationAttributes } from '../models/TextSnippet.js'

export type SnippetScope = 'all' | 'mine' | 'platform'

export interface SnippetFilter {
  kind?: SnippetKind
  category?: string
  q?: string
  scope?: SnippetScope
}

/** Acesso a `text_snippets`: itens do usuário + itens da plataforma (owner_id nulo). */
export class TextSnippetRepository {
  private static donos(ownerId: string, scope: SnippetScope = 'all'): WhereOptions {
    if (scope === 'mine') return { owner_id: ownerId }
    if (scope === 'platform') return { owner_id: null }
    return { [Op.or]: [{ owner_id: ownerId }, { owner_id: null }] }
  }

  static list(ownerId: string, f: SnippetFilter = {}) {
    const termo = f.q?.trim().toLowerCase()
    const and: WhereOptions[] = [this.donos(ownerId, f.scope)]
    if (f.kind) and.push({ kind: f.kind })
    if (f.category) and.push(sqlWhere(fn('lower', col('category')), f.category.trim().toLowerCase()))
    if (termo) {
      const like = `%${termo.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      and.push({
        [Op.or]: [
          sqlWhere(fn('lower', col('title')), { [Op.like]: like }),
          sqlWhere(fn('lower', col('content')), { [Op.like]: like }),
        ],
      })
    }
    return TextSnippet.findAll({
      where: { [Op.and]: and },
      order: [
        ['kind', 'ASC'],
        ['category', 'ASC'],
        ['sort_order', 'ASC'],
        ['title', 'ASC'],
      ],
    })
  }

  static async categories(ownerId: string): Promise<string[]> {
    const linhas = await TextSnippet.findAll({
      where: this.donos(ownerId),
      attributes: [[fn('DISTINCT', col('category')), 'category']],
      raw: true,
    })
    return (linhas as unknown as { category: string }[]).map((l) => l.category).sort((a, b) => a.localeCompare(b, 'pt-BR'))
  }

  /** Item visível para o usuário: dele ou da plataforma. */
  static findVisible(id: string, ownerId: string) {
    return TextSnippet.findOne({ where: { id, ...this.donos(ownerId) } })
  }

  /** Título já usado pelo mesmo dono (ou pela plataforma, se ownerId for null) no mesmo tipo? */
  static async titleTaken(ownerId: string | null, kind: SnippetKind, title: string, exceptId?: string): Promise<boolean> {
    const n = await TextSnippet.count({
      where: {
        owner_id: ownerId,
        kind,
        ...(exceptId ? { id: { [Op.ne]: exceptId } } : {}),
        [Op.and]: [sqlWhere(fn('lower', col('title')), title.trim().toLowerCase())],
      },
    })
    return n > 0
  }

  static create(data: TextSnippetCreationAttributes) {
    return TextSnippet.create(data)
  }
}
