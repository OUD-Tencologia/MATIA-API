import { expect, it, beforeAll, describe, afterAll, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import Fastify from 'fastify'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import fastifyJwt from '@fastify/jwt'
import sequelize from './helpers/registerAllModels.js'
import profileRoutes from '../src/routes/profileRoutes.js'
import Profile from '../src/models/profile.js'
import DocumentTemplate from '../src/models/DocumentTemplate.js'
import UserSignature from '../src/models/UserSignature.js'
import TextSnippet from '../src/models/TextSnippet.js'
import Company from '../src/models/company.js'
import { minioStore } from './helpers/minioMock.js'

// Hoje /profile é multi-tenant: toda rota exige autenticação, e o Controller
// lê `role`/`empresa_id` do token para decidir o que o usuário pode ver/criar
// (ver src/controllers/ProfileController.ts + src/repositories/UserRepository.ts).
describe('ProfileRoutes - Testes de Integração', () => {
  let app: FastifyInstance
  let adminToken: string
  let createdUserID: string

  const testUser = {
    nome: 'Usuário-de-Teste Rotas',
    email: 'test.routes@email.com',
    cpf: '52998224725',
    telefone: '11988887777',
    data_nascimento: '1995-05-15',
    profile_password: 'password123',
  }

  beforeAll(async () => {
    await sequelize.sync({ force: true })

    app = Fastify()

    await app.register(fastifyJwt, {
      secret: 'test-secret-key',
    })

    app.decorate(
      'authenticate',
      async (request: FastifyRequest, reply: FastifyReply) => {
        try {
          await request.jwtVerify()
        } catch (err) {
          reply.code(401).send({ message: 'Unauthorized' })
        }
      }
    )

    await app.register(profileRoutes, { prefix: '/profile' })

    await app.ready()

    // SUPER-ADMIN com empresa_id null: ignora o filtro por empresa no
    // UserRepository, então consegue criar/ler/atualizar/apagar livremente.
    adminToken = app.jwt.sign({ id: 'admin-id', role: 'SUPER-ADMIN', empresa_id: null })
  })

  afterAll(async () => {
    await app.close()
    await sequelize.close()
  })

  describe('POST /profile', () => {
    it('deve retornar 401 ao tentar criar sem token (rota exige autenticação)', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/profile',
        payload: testUser,
      })

      expect(response.statusCode).toBe(401)
    })

    it('deve criar um novo perfil com sucesso', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/profile',
        headers: {
          authorization: `Bearer ${adminToken}`,
        },
        payload: testUser,
      })

      const body = JSON.parse(response.body)

      expect(response.statusCode).toBe(201)
      expect(body.success).toBe(true)
      expect(body.data.nome).toBe(testUser.nome)
      expect(body.data.id).toBeDefined()

      createdUserID = body.data.id
    })

    it('deve rejeitar email duplicado', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/profile',
        headers: {
          authorization: `Bearer ${adminToken}`,
        },
        payload: { ...testUser, cpf: '71428793860', telefone: '11977776666' },
      })

      expect(response.statusCode).toBe(409)
    })
  })

  describe('GET /profile/:id', () => {
    it('deve buscar um perfil por id quando autenticado', async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/profile/${createdUserID}`,
        headers: {
          authorization: `Bearer ${adminToken}`,
        },
      })

      const body = JSON.parse(response.body)

      expect(response.statusCode).toBe(200)
      expect(body.success).toBe(true)
      expect(body.data.id).toBe(createdUserID)
    })

    it('deve retornar 401 ao tentar acessar sem token', async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/profile/${createdUserID}`,
      })

      expect(response.statusCode).toBe(401)
    })
  })

  describe('PUT /profile/:id', () => {
    it('deve atualizar o nome do perfil', async () => {
      const novoNome = 'Nome Atualizado'

      const response = await app.inject({
        method: 'PUT',
        url: `/profile/${createdUserID}`,
        headers: {
          authorization: `Bearer ${adminToken}`,
        },
        payload: {
          nome: novoNome,
        },
      })

      const body = JSON.parse(response.body)

      expect(response.statusCode).toBe(200)
      expect(body.success).toBe(true)
      expect(body.data.nome).toBe(novoNome)
    })

    it('deve retornar 401 ao tentar atualizar sem token', async () => {
      const response = await app.inject({
        method: 'PUT',
        url: `/profile/${createdUserID}`,
        payload: {
          nome: 'Outro Nome',
        },
      })

      expect(response.statusCode).toBe(401)
    })
  })

  describe('DELETE /profile/:id', () => {
    it('remove os arquivos do usuário no MinIO e os registros dele (FR-037), sem tocar nos de outros', async () => {
      const arquivo = (k: string) => minioStore.set(k, { buffer: Buffer.from('x'), contentType: 'application/octet-stream' })
      arquivo(`users/${createdUserID}/templates/t1/a.docx`)
      arquivo(`users/${createdUserID}/signature/assinatura.png`)
      arquivo(`users/${createdUserID}/generated/d1.docx`)
      arquivo(`avatars/${createdUserID}/foto.jpg`)
      arquivo(`pdfs/super-admin/${createdUserID}/abc-resposta.pdf`)
      arquivo('users/outro-usuario/generated/d2.docx')
      arquivo('pdfs/super-admin/outro-usuario/x.pdf')
      await DocumentTemplate.create({ owner_id: createdUserID, name: 'T', source: 'upload', storage_key: `users/${createdUserID}/templates/t1/a.docx`, file_size: 1 } as any)
      await UserSignature.create({ owner_id: createdUserID, display_name: 'Fulano', qualification: 'Advogado', oab_number: '12345', oab_uf: 'MT' } as any)
      await TextSnippet.create({ owner_id: createdUserID, kind: 'snippet', category: 'Fechos', title: 'Meu fecho', content: 'x' } as any)

      const response = await app.inject({ method: 'DELETE', url: `/profile/${createdUserID}`, headers: { authorization: `Bearer ${adminToken}` } })
      expect(response.statusCode).toBe(204)
      expect([...minioStore.keys()].filter((k) => k.includes(createdUserID))).toEqual([])
      expect(minioStore.has('users/outro-usuario/generated/d2.docx')).toBe(true)
      expect(minioStore.has('pdfs/super-admin/outro-usuario/x.pdf')).toBe(true)
      expect(await Profile.findByPk(createdUserID)).toBeNull()
      expect(await DocumentTemplate.count({ where: { owner_id: createdUserID } })).toBe(0)
      expect(await UserSignature.count({ where: { owner_id: createdUserID } })).toBe(0)
      expect(await TextSnippet.count({ where: { owner_id: createdUserID } })).toBe(0)
    })

    it('usuário de empresa: apaga também os PDFs da pasta da empresa', async () => {
      const empresa = await Company.create({ name: 'Escritório PDF', code: 'PDF1', cnpj: '11222333000181', email: 'pdf@escritorio.com', phone: '6533334444', plano: 'basico' } as any)
      const empresaId = empresa.get('id') as string
      const u = await Profile.create({
        nome: 'Usuário Empresa', email: 'empresa.pdf@email.com', cpf: '11144477735', telefone: '11911112222',
        data_nascimento: '1990-01-01', profile_password: 'x', role: 'USER', status: 'ativo', empresa_id: empresaId,
      } as any)
      const id = u.get('id') as string
      minioStore.set(`pdfs/${empresaId}/${id}/a.pdf`, { buffer: Buffer.from('x'), contentType: 'application/pdf' })
      minioStore.set(`pdfs/${empresaId}/colega/b.pdf`, { buffer: Buffer.from('x'), contentType: 'application/pdf' })
      const res = await app.inject({ method: 'DELETE', url: `/profile/${id}`, headers: { authorization: `Bearer ${adminToken}` } })
      expect(res.statusCode).toBe(204)
      expect(minioStore.has(`pdfs/${empresaId}/${id}/a.pdf`)).toBe(false)
      expect(minioStore.has(`pdfs/${empresaId}/colega/b.pdf`)).toBe(true)
    })

    it('usuário inexistente → 404, sem apagar arquivos', async () => {
      minioStore.set('users/00000000-0000-4000-8000-000000000000/x.docx', { buffer: Buffer.from('x'), contentType: 'x' })
      const response = await app.inject({ method: 'DELETE', url: '/profile/00000000-0000-4000-8000-000000000000', headers: { authorization: `Bearer ${adminToken}` } })
      expect(response.statusCode).toBe(404)
      expect(minioStore.has('users/00000000-0000-4000-8000-000000000000/x.docx')).toBe(true)
    })

    it('Deve retornar erro 401 ao tentar acessar sem token', async () => {
      const response = await app.inject({
        method: 'DELETE',
        url: `/profile/${createdUserID}`,
      })

      expect(response.statusCode).toBe(401)
    })
  })
})
