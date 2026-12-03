import { describe, it, expect, afterAll, beforeAll } from 'vitest'
import {
  createDocumentsTagsRelation,
  getDocumentsTagsRelationById,
  deleteDocumentsTagsRelation,
} from '../src/controllers/documents_tags_relationController.js'
import sequelize from './helpers/registerAllModels.js'
import type { FastifyRequest } from 'fastify'
import { createProfile } from './helpers/createTestProfile.js'
import { createDocuments } from '../src/controllers/documentsController.js'
import { createDocumentsTags } from '../src/controllers/documents_tagsController.js'

/** Dono das requisições (o perfil criado no primeiro teste). */
let DONO = ''

describe('DocumentsTagRelation', async () => {
  let documentsTagsRelationID: string
  let docID: string
  let docTagID: string

  beforeAll(async () => {
    await sequelize.sync({ force: true })
  })

  afterAll(async () => {
    await sequelize.close()
  })

  describe('createDocumentsTagsRelation', () => {
    it('Deve criar o relatório com sucesso', async () => {
      const profileReq = {
        body: {
          nome: 'Usuário-de-Teste Rotas',
          email: 'test.routes@email.com',
          cpf: '52998224725',
          telefone: '11988887777',
          data_nascimento: '1995-05-15',
          profile_password: 'password123',
        },
      } as unknown as FastifyRequest

      const profileBody = await createProfile(profileReq)

      const profileID = profileBody.data.id
      DONO = profileID

      const docReq = {
        user: { id: DONO, role: 'USER', empresa_id: null },
        body: {
          user_id: profileID,
          original_name: 'Nome original',
          storage_path: 'Caminho de armazenamento',
          file_type: 'Tipo de arquivo',
          file_size: 25,
          status: 'enviando',
          progress: 20,
        },
      } as unknown as FastifyRequest

      const docBody = await createDocuments(docReq)

      docID = docBody.data.id

      const docTagReq = {
        user: { id: DONO, role: 'USER', empresa_id: null },
        body: {
          name: 'nome-de-tag',
          color: 'vermelho',
        },
      } as unknown as FastifyRequest

      const docTagBody = await createDocumentsTags(docTagReq)

      docTagID = docTagBody.data.id

      const req = {
        user: { id: DONO, role: 'USER', empresa_id: null },
        body: {
          tag_id: docTagID,
          document_id: docID,
        },
      } as unknown as FastifyRequest

      const result = await createDocumentsTagsRelation(req)

      expect(result.success).toBe(true)
      expect(result.data).toHaveProperty('id')
      expect(result.data.document_id).toBe(docID)
      expect(result.data.tag_id).toBe(docTagID)

      documentsTagsRelationID = result.data.id
    })

    it('Deve rejeitar caso a requisição esteja vazia', async () => {
      const req = {
        user: { id: DONO, role: 'USER', empresa_id: null },
        body: {},
      } as unknown as FastifyRequest

      await expect(createDocumentsTagsRelation(req)).rejects.toThrow()
    })

    it('Deve rejeitar caso a requisição não contenha dados obrigatórios', async () => {
      const req = {
        user: { id: DONO, role: 'USER', empresa_id: null },
        body: {
          document_id: 'teste-erro',
        },
      } as unknown as FastifyRequest

      await expect(createDocumentsTagsRelation(req)).rejects.toThrow()
    })
  })

  describe('getDocumentsTagsRelationByID', () => {
    it('Deve encontrar a relaçao com sucesso', async () => {
      const req = {
        user: { id: DONO, role: 'USER', empresa_id: null },
        params: {
          id: documentsTagsRelationID,
        },
      } as unknown as FastifyRequest

      const result = await getDocumentsTagsRelationById(req)

      expect(result.success).toBe(true)
      expect(result.data?.document_id).toBe(docID)
      expect(result.data?.tag_id).toBe(docTagID)
    })

    it('Deve retornar erro para ID inexistente', async () => {
      const req = {
        user: { id: DONO, role: 'USER', empresa_id: null },
        params: {
          id: '00000000-0000-0000-0000-000000000000',
        },
      } as unknown as FastifyRequest

      await expect(getDocumentsTagsRelationById(req)).rejects.toThrow()
    })

    it('Deve retornar erro para ID inválido', async () => {
      const req = {
        user: { id: DONO, role: 'USER', empresa_id: null },
        params: {
          id: 'ID inválido',
        },
      } as unknown as FastifyRequest

      await expect(getDocumentsTagsRelationById(req)).rejects.toThrow()
    })
  })

  describe('deleteDocumentsTagsRelation', () => {
    it('Deve deletar o log om sucesso', async () => {
      const req = {
        user: { id: DONO, role: 'USER', empresa_id: null },
        params: {
          id: documentsTagsRelationID,
        },
      } as unknown as FastifyRequest

      const result = await deleteDocumentsTagsRelation(req)

      expect(result.success).toBe(true)
    })

    it('Deve confirmar que deletou com sucesso', async () => {
      const req = {
        user: { id: DONO, role: 'USER', empresa_id: null },
        params: {
          id: documentsTagsRelationID,
        },
      } as unknown as FastifyRequest

      await expect(getDocumentsTagsRelationById(req)).rejects.toThrow()
    })

    it('Deve retornar erro para ID inválido', async () => {
      const req = {
        user: { id: DONO, role: 'USER', empresa_id: null },
        params: {
          id: 'ID inválido',
        },
      } as unknown as FastifyRequest

      await expect(deleteDocumentsTagsRelation(req)).rejects.toThrow()
    })

    it('Deve retornar erro para ID inexistente', async () => {
      const req = {
        user: { id: DONO, role: 'USER', empresa_id: null },
        params: {
          id: '00000000-0000-0000-0000-000000000000',
        },
      } as unknown as FastifyRequest

      await expect(deleteDocumentsTagsRelation(req)).rejects.toThrow()
    })
  })
})
