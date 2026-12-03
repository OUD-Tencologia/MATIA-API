import DocumentTemplate from '../models/DocumentTemplate.js'

/** Acesso a `document_templates`, sempre filtrado pelo dono (Princípio III). Ampliado na US2. */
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
}
