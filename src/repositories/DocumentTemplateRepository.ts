import { Op, fn, col, where as sqlWhere, type Transaction } from 'sequelize'
import sequelize from '../db.js'
import DocumentTemplate, { type DocumentTemplateCreationAttributes } from '../models/DocumentTemplate.js'

/** Acesso a `document_templates`, sempre filtrado pelo dono (Princípio III). */
export class DocumentTemplateRepository {
  static findByIdForOwner(id: string, ownerId: string) {
    return DocumentTemplate.findOne({ where: { id, owner_id: ownerId } })
  }

  static findDefault(ownerId: string) {
    return DocumentTemplate.findOne({ where: { owner_id: ownerId, is_default: true } })
  }

  /** Lista para seletores: padrão primeiro, depois os mais recentes. */
  static listForOwner(ownerId: string) {
    return DocumentTemplate.findAll({
      where: { owner_id: ownerId },
      order: [
        ['is_default', 'DESC'],
        ['updated_at', 'DESC'],
      ],
    })
  }

  /** Já existe template com esse nome (sem diferenciar maiúsculas) para o dono? */
  static async nameTaken(ownerId: string, name: string, exceptId?: string): Promise<boolean> {
    const n = await DocumentTemplate.count({
      where: {
        owner_id: ownerId,
        ...(exceptId ? { id: { [Op.ne]: exceptId } } : {}),
        [Op.and]: [sqlWhere(fn('lower', col('name')), name.trim().toLowerCase())],
      },
    })
    return n > 0
  }

  /** Cria; com `is_default`, desmarca os outros na mesma transação. */
  static create(data: DocumentTemplateCreationAttributes) {
    return sequelize.transaction(async (t) => {
      if (data.is_default) await this.clearDefault(data.owner_id, t)
      return DocumentTemplate.create(data, { transaction: t })
    })
  }

  /** Marca como padrão (no máximo um por usuário — índice único parcial). */
  static setDefault(template: DocumentTemplate) {
    return sequelize.transaction(async (t) => {
      await this.clearDefault(template.get('owner_id') as string, t)
      return template.update({ is_default: true }, { transaction: t })
    })
  }

  private static clearDefault(ownerId: string, transaction: Transaction) {
    return DocumentTemplate.update({ is_default: false }, { where: { owner_id: ownerId, is_default: true }, transaction })
  }
}
