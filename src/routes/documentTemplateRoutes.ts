import type { FastifyInstance } from 'fastify'
import { DocumentTemplateController as C } from '../controllers/DocumentTemplateController.js'

const tags = ['Templates (papel timbrado)']
const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
  additionalProperties: false,
} as const

/** /api/document-templates (contracts/api.md §1). Uploads em multipart/form-data. */
const documentTemplateRoutes = async (fastify: FastifyInstance) => {
  const auth = { preHandler: [fastify.authenticate] }

  fastify.get('/', { ...auth, schema: { tags, summary: 'Lista os templates do usuário (padrão primeiro)' } }, C.list)
  fastify.post('/upload', { ...auth, schema: { tags, summary: 'Envia um .docx (campo file, ≤ 10 MB), name e is_default opcionais', consumes: ['multipart/form-data'] } }, C.upload)
  fastify.post('/builder', { ...auth, schema: { tags, summary: 'Cria pelo formulário guiado: data (JSON) e logo (PNG/JPG ≤ 2 MB)', consumes: ['multipart/form-data'] } }, C.builder)
  fastify.put('/:id', { ...auth, schema: { tags, summary: 'Renomeia; no formulário guiado, também edita campos e logo (JSON ou multipart)', params: idParams, consumes: ['application/json', 'multipart/form-data'] } }, C.update as any)
  fastify.post('/:id/default', { ...auth, schema: { tags, summary: 'Marca como padrão', params: idParams } }, C.setDefault as any)
  fastify.post('/:id/duplicate', { ...auth, schema: { tags, summary: 'Duplica o template', params: idParams } }, C.duplicate as any)
  fastify.get('/:id/file-url', { ...auth, schema: { tags, summary: 'URL temporária (15 min) do .docx', params: idParams } }, C.fileUrl as any)
  fastify.delete('/:id', { ...auth, schema: { tags, summary: 'Exclui o template e os arquivos', params: idParams } }, C.remove as any)
}

export default documentTemplateRoutes
