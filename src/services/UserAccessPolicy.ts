/**
 * Regras de quem pode gerenciar usuários (auditoria de segurança 2026-12-03).
 *
 *  - USER não gerencia ninguém (só o próprio perfil, por /profile/me).
 *  - ADMIN gerencia apenas usuários da própria empresa, nunca um SUPER-ADMIN,
 *    e só concede os papéis ADMIN e USER.
 *  - SUPER-ADMIN gerencia todos e concede qualquer papel.
 *
 * Recurso fora do alcance responde 404 (não revela que existe).
 */
import { ForbiddenError, UserNotFoundError } from '../errors/errors.js'
import Profile from '../models/profile.js'

export type Role = 'SUPER-ADMIN' | 'ADMIN' | 'USER'

export interface Requester {
  id: string
  role: string
  empresa_id: string | null
}

export const isSuperAdmin = (r: Pick<Requester, 'role'>) => r.role === 'SUPER-ADMIN'

export class UserAccessPolicy {
  /** Só ADMIN (com empresa) e SUPER-ADMIN gerenciam usuários. */
  static assertCanManageUsers(req: Requester): void {
    if (isSuperAdmin(req)) return
    if (req.role === 'ADMIN' && req.empresa_id) return
    throw new ForbiddenError('Apenas administradores podem gerenciar usuários.')
  }

  /** ADMIN não concede SUPER-ADMIN. */
  static assertCanAssignRole(req: Requester, role: string | undefined): void {
    if (role === undefined || isSuperAdmin(req)) return
    if (role === 'SUPER-ADMIN') {
      throw new ForbiddenError('Apenas o Super Administrador pode conceder o papel SUPER-ADMIN.')
    }
  }

  /** O alvo precisa estar ao alcance de quem pede (mesma empresa e não SUPER-ADMIN, para o ADMIN). */
  static async assertCanTouch(req: Requester, targetId: string): Promise<void> {
    this.assertCanManageUsers(req)
    if (isSuperAdmin(req)) return
    const alvo = await Profile.findOne({ where: { id: targetId }, attributes: ['id', 'empresa_id', 'role'] })
    if (!alvo || alvo.get('empresa_id') !== req.empresa_id || alvo.get('role') === 'SUPER-ADMIN') {
      throw new UserNotFoundError()
    }
  }
}

/** Campos que o próprio usuário pode mudar em /profile/me. */
export const SELF_EDITABLE_FIELDS = ['nome', 'email', 'cpf', 'telefone', 'data_nascimento', 'area_juridica', 'avatar_url'] as const

/** Campos que um administrador pode definir ao criar/editar outro usuário. */
export const ADMIN_EDITABLE_FIELDS = [...SELF_EDITABLE_FIELDS, 'role', 'status', 'profile_password'] as const

export function pick<T extends object>(data: T, campos: readonly string[]): Partial<T> {
  const out: Record<string, unknown> = {}
  for (const c of campos) if (c in data && (data as any)[c] !== undefined) out[c] = (data as any)[c]
  return out as Partial<T>
}
