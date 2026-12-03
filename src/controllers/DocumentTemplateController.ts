import type { FastifyReply, FastifyRequest } from 'fastify'
import { ValidationError } from '../errors/errors.js'
import { DocumentTemplateService, LOGO_MAX_BYTES } from '../services/DocumentTemplateService.js'
import { TEMPLATE_MAX_BYTES } from '../services/docx/DocxValidator.js'
import { boolField, parseJsonField, readMultipart } from '../utils/multipart.js'
import { successResponse } from '../utils/response.js'

type ComId = FastifyRequest<{ Params: { id: string } }>
const dono = (r: FastifyRequest) => (r.user as { id: string }).id

/** /api/document-templates — o dono vem sempre do token. */
export class DocumentTemplateController {
  static async list(request: FastifyRequest, reply: FastifyReply) {
    return reply.send(successResponse(await DocumentTemplateService.list(dono(request))))
  }

  static async upload(request: FastifyRequest, reply: FastifyReply) {
    const { fields, files } = await readMultipart(request, { file: TEMPLATE_MAX_BYTES })
    if (!files['file']) throw new ValidationError('Envie o arquivo .docx do template.')
    const t = await DocumentTemplateService.upload(dono(request), files['file'], {
      name: fields['name'],
      is_default: boolField(fields['is_default']),
    })
    return reply.status(201).send(successResponse(t, 'Template cadastrado'))
  }

  static async builder(request: FastifyRequest, reply: FastifyReply) {
    const { fields, files } = await readMultipart(request, { logo: LOGO_MAX_BYTES })
    const data = parseJsonField(fields['data'], 'data') as Record<string, unknown> | undefined
    if (!data) throw new ValidationError('Envie os dados do timbre no campo "data".')
    const t = await DocumentTemplateService.createFromBuilder(dono(request), {
      data,
      name: typeof data['name'] === 'string' ? data['name'] : null,
      is_default: data['is_default'] === true,
      logo: files['logo']?.buffer ?? null,
    })
    return reply.status(201).send(successResponse(t, 'Template criado'))
  }

  static async update(request: ComId, reply: FastifyReply) {
    const { fields, files } = await readMultipart(request, { logo: LOGO_MAX_BYTES })
    const t = await DocumentTemplateService.update(dono(request), request.params.id, {
      name: fields['name'],
      data: parseJsonField(fields['data'], 'data'),
      logo: files['logo']?.buffer ?? null,
      remove_logo: boolField(fields['remove_logo']),
    })
    return reply.send(successResponse(t, 'Template atualizado'))
  }

  static async setDefault(request: ComId, reply: FastifyReply) {
    return reply.send(successResponse(await DocumentTemplateService.setDefault(dono(request), request.params.id)))
  }

  static async duplicate(request: ComId, reply: FastifyReply) {
    return reply.status(201).send(successResponse(await DocumentTemplateService.duplicate(dono(request), request.params.id)))
  }

  static async fileUrl(request: ComId, reply: FastifyReply) {
    return reply.send(successResponse(await DocumentTemplateService.fileUrl(dono(request), request.params.id)))
  }

  static async remove(request: ComId, reply: FastifyReply) {
    await DocumentTemplateService.remove(dono(request), request.params.id)
    return reply.status(204).send()
  }
}
