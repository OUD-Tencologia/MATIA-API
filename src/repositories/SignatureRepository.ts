import UserSignature, { type UserSignatureCreationAttributes } from '../models/UserSignature.js'

/** Acesso a `user_signatures` (uma por usuário, sempre filtrada pelo dono). */
export class SignatureRepository {
  static findByOwner(ownerId: string) {
    return UserSignature.findOne({ where: { owner_id: ownerId } })
  }

  /** Cria ou atualiza a assinatura do dono. */
  static async upsert(ownerId: string, data: Omit<UserSignatureCreationAttributes, 'owner_id'>) {
    const atual = await this.findByOwner(ownerId)
    if (atual) return atual.update(data)
    return UserSignature.create({ ...data, owner_id: ownerId })
  }

  static async deleteByOwner(ownerId: string): Promise<number> {
    return UserSignature.destroy({ where: { owner_id: ownerId } })
  }
}
