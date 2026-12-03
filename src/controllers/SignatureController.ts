import type { FastifyReply, FastifyRequest } from 'fastify'
import { ValidationError } from '../errors/errors.js'
import { SIGNATURE_IMAGE_MAX_BYTES, SignatureService } from '../services/SignatureService.js'
import { parseJsonField, readMultipart } from '../utils/multipart.js'
import { successResponse } from '../utils/response.js'

const dono = (r: FastifyRequest) => (r.user as { id: string }).id

/** /api/signature — uma assinatura por usuário; o dono vem sempre do token. */
export class SignatureController {
  static async get(request: FastifyRequest, reply: FastifyReply) {
    return reply.send(successResponse(await SignatureService.get(dono(request))))
  }

  static async upsert(request: FastifyRequest, reply: FastifyReply) {
    const { fields, files } = await readMultipart(request, { image: SIGNATURE_IMAGE_MAX_BYTES })
    const data = parseJsonField(fields['data'], 'data')
    if (data === undefined) throw new ValidationError('Envie os dados da assinatura no campo "data".')
    const s = await SignatureService.upsert(dono(request), data, files['image']?.buffer ?? null)
    return reply.send(successResponse(s, 'Assinatura salva'))
  }

  static async removeImage(request: FastifyRequest, reply: FastifyReply) {
    return reply.send(successResponse(await SignatureService.removeImage(dono(request)), 'Imagem removida'))
  }

  static async remove(request: FastifyRequest, reply: FastifyReply) {
    await SignatureService.remove(dono(request))
    return reply.status(204).send()
  }
}
