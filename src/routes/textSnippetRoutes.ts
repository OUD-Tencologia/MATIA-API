import type { FastifyInstance } from 'fastify'
import { TextSnippetController as C } from '../controllers/TextSnippetController.js'
import { textSnippetSchemas as s } from '../schemas/textSnippetSchema.js'

const tags = ['Textos prontos e atalhos']

/** /api/text-snippets (contracts/api.md §3). */
const textSnippetRoutes = async (fastify: FastifyInstance) => {
  const auth = { preHandler: [fastify.authenticate] }

  fastify.get('/', { ...auth, schema: { tags, summary: 'Itens do usuário + plataforma (is_platform)', querystring: s.listQuery } }, C.list as any)
  fastify.get('/categories', { ...auth, schema: { tags, summary: 'Categorias existentes (usuário + plataforma)' } }, C.categories)
  fastify.post('/', { ...auth, schema: { tags, summary: 'Cria; scope=platform exige SUPER-ADMIN', body: s.body } }, C.create as any)
  fastify.put('/:id', { ...auth, schema: { tags, summary: 'Atualiza item próprio (ou da plataforma, se SUPER-ADMIN)', params: s.idParams, body: s.body } }, C.update as any)
  fastify.post('/:id/duplicate', { ...auth, schema: { tags, summary: 'Cópia pessoal', params: s.idParams } }, C.duplicate as any)
  fastify.delete('/:id', { ...auth, schema: { tags, summary: 'Exclui', params: s.idParams } }, C.remove as any)
}

export default textSnippetRoutes
