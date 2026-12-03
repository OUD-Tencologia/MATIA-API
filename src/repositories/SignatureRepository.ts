import UserSignature from '../models/UserSignature.js'

/** Acesso a `user_signatures` (uma por usuário). Ampliado na US3. */
export class SignatureRepository {
  static findByOwner(ownerId: string) {
    return UserSignature.findOne({ where: { owner_id: ownerId } })
  }
}
