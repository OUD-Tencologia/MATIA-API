import type { FastifyInstance } from 'fastify'
import { SignatureController as C } from '../controllers/SignatureController.js'
import { signatureResponse as response } from '../schemas/signatureSchema.js'

const tags = ['Assinatura']

/** /api/signature (contracts/api.md §2). PUT em multipart/form-data: `data` (JSON) e `image` opcional. */
const signatureRoutes = async (fastify: FastifyInstance) => {
  const auth = { preHandler: [fastify.authenticate] }

  fastify.get('/', { ...auth, schema: { tags, summary: 'Assinatura do usuário (data: null se não houver)', response } }, C.get)
  fastify.put('/', { ...auth, schema: { tags, summary: 'Cria/atualiza: data (JSON) e image (PNG/JPG ≤ 1 MB, opcional)', consumes: ['multipart/form-data'], response } }, C.upsert)
  fastify.delete('/image', { ...auth, schema: { tags, summary: 'Remove só a imagem da assinatura', response } }, C.removeImage)
  fastify.delete('/', { ...auth, schema: { tags, summary: 'Remove a assinatura' } }, C.remove)
}

export default signatureRoutes
