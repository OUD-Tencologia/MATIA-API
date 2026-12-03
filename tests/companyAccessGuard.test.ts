import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import fastifyJwt from '@fastify/jwt'
import sequelize from './helpers/registerAllModels.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import { CompanyAccessGuard } from '../src/services/CompanyAccessGuard.js'
import { CompanySuspendedError, UserNotFoundError } from '../src/errors/errors.js'
import DocumentTemplate from '../src/models/DocumentTemplate.js'
import UserSignature from '../src/models/UserSignature.js'
import Profile from '../src/models/profile.js'

describe('CompanyAccessGuard', () => {
  let actors: Actors

  beforeAll(async () => {
    await sequelize.sync({ force: true })
    const app = Fastify()
    await app.register(fastifyJwt, { secret: 'test-secret-key' })
    await app.ready()
    actors = await createActors(app)
    await app.close()
  })

  it('usuário de empresa ativa: devolve a empresa dele', async () => {
    const acesso = await CompanyAccessGuard.assertActive(actors.userA.id)
    expect(acesso).toEqual({ userId: actors.userA.id, companyId: actors.userA.companyId, role: 'USER' })
  })

  it('SUPER-ADMIN não tem empresa', async () => {
    const acesso = await CompanyAccessGuard.assertActive(actors.superAdmin.id)
    expect(acesso.companyId).toBeNull()
    expect(acesso.role).toBe('SUPER-ADMIN')
  })

  it('empresa suspensa → 403 COMPANY_SUSPENDED', async () => {
    const erro = await CompanyAccessGuard.assertActive(actors.suspended.id).catch((e) => e)
    expect(erro).toBeInstanceOf(CompanySuspendedError)
    expect(erro.statusCode).toBe(403)
    expect(erro.code).toBe('COMPANY_SUSPENDED')
  })

  it('usuário sem empresa (e que não é SUPER-ADMIN) → 403', async () => {
    await Profile.update({ empresa_id: null } as any, { where: { id: actors.userB.id } })
    await expect(CompanyAccessGuard.assertActive(actors.userB.id)).rejects.toBeInstanceOf(CompanySuspendedError)
    await Profile.update({ empresa_id: actors.userB.companyId } as any, { where: { id: actors.userB.id } })
  })

  it('usuário inexistente → 404', async () => {
    await expect(CompanyAccessGuard.assertActive('00000000-0000-0000-0000-000000000000')).rejects.toBeInstanceOf(
      UserNotFoundError
    )
  })
})

describe('models da spec 001', () => {
  it('profile.docx_skip_confirmation começa false', async () => {
    const [perfil] = await Profile.findAll({ limit: 1 })
    expect(perfil!.get('docx_skip_confirmation')).toBe(false)
  })

  it('no máximo um template padrão por usuário', async () => {
    const [perfil] = await Profile.findAll({ limit: 1 })
    const base = { owner_id: perfil!.id, source: 'upload' as const, storage_key: 'k', file_size: 1 }
    await DocumentTemplate.create({ ...base, name: 'Um', is_default: true })
    await DocumentTemplate.create({ ...base, name: 'Dois', is_default: false })
    await expect(DocumentTemplate.create({ ...base, name: 'Três', is_default: true })).rejects.toThrow()
  })

  it('uma assinatura por usuário', async () => {
    const [perfil] = await Profile.findAll({ limit: 1 })
    const base = { owner_id: perfil!.id, display_name: 'Ana', qualification: 'Advogada', oab_number: '123', oab_uf: 'SP' }
    await UserSignature.create(base)
    await expect(UserSignature.create(base)).rejects.toThrow()
  })
})

afterAll(async () => {
  await sequelize.close()
})
