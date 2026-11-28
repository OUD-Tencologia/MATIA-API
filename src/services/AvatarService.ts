import { randomUUID } from 'crypto'
import Profile from '../models/profile.js'
import { MinioService } from './Minioservice.js'
import { UserNotFoundError, ValidationError } from '../errors/errors.js'

export const TAMANHO_MAX_AVATAR = 2 * 1024 * 1024 // 2 MB (o front já reduz para 512×512)

const EXTENSOES: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
}

/** Prefixo público das fotos: GET /api/profile/avatar/<userId>/<arquivo>. */
const PREFIXO_URL = '/api/profile/avatar/'

/** Nome do arquivo gerado por nós: <uuid>.<ext>. Usado também para validar a rota pública. */
export const ARQUIVO_AVATAR = /^[0-9a-f-]{36}\.(jpg|png|webp)$/

export class AvatarService {

    /** Salva a nova foto, aponta o perfil para ela e apaga a anterior. Devolve a nova avatar_url. */
    static async atualizar(userId: string, buffer: Buffer, mimeType: string): Promise<string> {
        const ext = EXTENSOES[mimeType]
        if (!ext) throw new ValidationError('Use uma imagem JPG, PNG ou WebP.')
        if (!buffer.length || buffer.length > TAMANHO_MAX_AVATAR) {
            throw new ValidationError('A imagem deve ter no máximo 2 MB.')
        }

        const perfil = await Profile.findByPk(userId)
        if (!perfil) throw new UserNotFoundError(userId)

        const objectName = `avatars/${userId}/${randomUUID()}.${ext}`
        await MinioService.uploadObjeto(objectName, buffer, mimeType)

        const anterior = perfil.get('avatar_url') as string | null
        const avatarUrl = `${PREFIXO_URL}${userId}/${objectName.split('/').pop()}`
        await perfil.update({ avatar_url: avatarUrl })
        await this.apagarArquivo(anterior)

        return avatarUrl
    }

    static async remover(userId: string): Promise<void> {
        const perfil = await Profile.findByPk(userId)
        if (!perfil) throw new UserNotFoundError(userId)
        const anterior = perfil.get('avatar_url') as string | null
        await perfil.update({ avatar_url: null })
        await this.apagarArquivo(anterior)
    }

    /** Só apaga fotos guardadas por nós (URLs externas digitadas no cadastro ficam como estão). */
    private static async apagarArquivo(avatarUrl: string | null) {
        if (!avatarUrl?.startsWith(PREFIXO_URL)) return
        const [userId, arquivo] = avatarUrl.slice(PREFIXO_URL.length).split('/')
        try {
            await MinioService.deletar(`avatars/${userId}/${arquivo}`)
        } catch (err: any) {
            console.error('[AvatarService] Não foi possível apagar a foto anterior:', err?.message)
        }
    }
}
