import type { FastifyReply, FastifyRequest } from 'fastify'
import '@fastify/multipart'
import { AvatarService, ARQUIVO_AVATAR, TAMANHO_MAX_AVATAR } from '../services/AvatarService.js'
import { MinioService } from '../services/Minioservice.js'
import { ValidationError } from '../errors/errors.js'
import { successResponse } from '../utils/response.js'

export class AvatarController {

    /** POST /api/profile/me/avatar — multipart, campo `file`. */
    static async enviar(request: FastifyRequest) {
        const { id } = request.user as { id: string }
        const data = await request.file({ limits: { fileSize: TAMANHO_MAX_AVATAR } })
        if (!data) throw new ValidationError('Imagem não enviada.')
        const buffer = await data.toBuffer()
        if (data.file.truncated) throw new ValidationError('A imagem deve ter no máximo 2 MB.')

        const avatar_url = await AvatarService.atualizar(id, buffer, data.mimetype)
        return successResponse({ avatar_url }, 'Foto de perfil atualizada.')
    }

    /** DELETE /api/profile/me/avatar */
    static async remover(request: FastifyRequest) {
        const { id } = request.user as { id: string }
        await AvatarService.remover(id)
        return successResponse({ avatar_url: null }, 'Foto de perfil removida.')
    }

    /**
     * GET /api/profile/avatar/:userId/:arquivo — público (usado em <img>, que não envia token).
     * O nome do arquivo é um UUID aleatório, então a URL não é adivinhável.
     */
    static async servir(
        request: FastifyRequest<{ Params: { userId: string; arquivo: string } }>,
        reply: FastifyReply
    ) {
        const { userId, arquivo } = request.params
        if (!/^[0-9a-f-]{36}$/.test(userId) || !ARQUIVO_AVATAR.test(arquivo)) {
            return reply.status(404).send({ error: 'Imagem não encontrada.' })
        }
        try {
            const { stream, contentType, size } = await MinioService.lerObjeto(`avatars/${userId}/${arquivo}`)
            return reply
                .header('Content-Type', contentType || 'image/jpeg')
                .header('Content-Length', size)
                // Cada foto nova ganha outro nome: pode ficar em cache por muito tempo
                .header('Cache-Control', 'public, max-age=31536000, immutable')
                // O front pode estar em outra origem (dev); o helmet bloquearia o <img> por padrão
                .header('Cross-Origin-Resource-Policy', 'cross-origin')
                .send(stream)
        } catch {
            return reply.status(404).send({ error: 'Imagem não encontrada.' })
        }
    }
}
