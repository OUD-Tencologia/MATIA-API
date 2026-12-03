import { CompanyRepository } from '../repositories/CompanyRepository.js'
import { UserRepository } from '../repositories/UserRepository.js'
import { CompanySuspendedError, UserNotFoundError } from '../errors/errors.js'

export interface CompanyAccess {
  userId: string
  /** null para SUPER-ADMIN (não pertence a uma empresa) */
  companyId: string | null
  role: 'SUPER-ADMIN' | 'ADMIN' | 'USER'
}

/**
 * Valida que o usuário pode usar os fluxos de IA e de documentos (constituição, Princípio III):
 * existe, e — se não for SUPER-ADMIN — pertence a uma empresa ativa.
 * Usado pelo chat, pelos documentos enviados ao RAG e por toda escrita da spec 001.
 */
export class CompanyAccessGuard {
  static async assertActive(userId: string): Promise<CompanyAccess> {
    const user = await UserRepository.findByIdForAuth(userId)
    if (!user) throw new UserNotFoundError(userId)

    const rawUser: any = user.get ? user.get({ plain: true }) : user
    const role = rawUser.role as CompanyAccess['role']
    if (role === 'SUPER-ADMIN') return { userId, companyId: null, role }

    const companyId = rawUser.empresa_id as string | null
    if (!companyId) throw new CompanySuspendedError('Usuário não possui uma empresa vinculada.')

    const company = await CompanyRepository.findById(companyId)
    if (!company) throw new CompanySuspendedError('Empresa vinculada ao usuário não encontrada.')
    const rawCompany: any = company.get ? company.get({ plain: true }) : company
    if (rawCompany.active === false) throw new CompanySuspendedError()

    return { userId, companyId, role }
  }
}
