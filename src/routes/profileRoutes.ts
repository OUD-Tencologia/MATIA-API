import { authorize } from '../middleware/authorize.js'
import type { FastifyInstance } from 'fastify'
// Alterado para importar a classe estática diretamente
import { ProfileController } from '../controllers/ProfileController.js'

import {
    createProfileSchema,
    profileParamsSchema,
    updateProfileSchema,
} from '../schemas/profileSchema.js'
import {AuthController} from "../controllers/AuthController.js";
import { AvatarController } from '../controllers/AvatarController.js'

/**
 * Gestão de usuários (listar, criar, editar, apagar): só ADMIN (na própria empresa) e SUPER-ADMIN.
 * Antes bastava estar logado — um USER conseguia criar, apagar ou promover usuários.
 */
const apenasAdmins = authorize('ADMIN', 'SUPER-ADMIN')

const profileRoutes = async (fastify: FastifyInstance) => {
    // 1. PRIMEIRO: A rota estática /me (O "Eu" profissional)
    fastify.get(
        '/me',
        {
            schema: {
                tags: ['Profile'],
                summary: 'Obtém os dados completos do utilizador logado (via Token)',
                // ... seu schema de response
            },
            preHandler: [fastify.authenticate],
        },
        ProfileController.getSelf
    )
    // Essa é a rota que o seu botão "Salvar" no Angular vai usar!
    fastify.put(
        '/me',
        {
            schema: {
                tags: ['Profile'],
                summary: 'Atualiza os dados do utilizador logado (via Token)',
                body: updateProfileSchema.body, // Usa o schema de validação que você já tem
            },
            preHandler: [fastify.authenticate],
        },
        ProfileController.atualizarSelf // O novo método que criamos no Controller
    )

    // Spec 001: "não perguntar novamente" ao gerar Word
    fastify.patch(
        '/me/document-preferences',
        {
            schema: {
                tags: ['Profile'],
                summary: 'Preferências de geração de documentos (ex.: gerar o Word sem confirmação)',
                body: {
                    type: 'object',
                    required: ['skip_confirmation'],
                    properties: { skip_confirmation: { type: 'boolean' } },
                    additionalProperties: false,
                },
            },
            preHandler: [fastify.authenticate],
        },
        ProfileController.atualizarPreferenciasDocumento as any
    )

    // Foto de perfil do usuário logado
    fastify.post(
        '/me/avatar',
        {
            schema: {
                tags: ['Profile'],
                summary: 'Envia a foto de perfil (multipart, campo `file`: JPG, PNG ou WebP até 2 MB)',
                consumes: ['multipart/form-data'],
            },
            preHandler: [fastify.authenticate],
            config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
        },
        AvatarController.enviar
    )

    fastify.delete(
        '/me/avatar',
        {
            schema: { tags: ['Profile'], summary: 'Remove a foto de perfil' },
            preHandler: [fastify.authenticate],
        },
        AvatarController.remover
    )

    // Imagem pública da foto (o <img> não envia token)
    fastify.get(
        '/avatar/:userId/:arquivo',
        { schema: { tags: ['Profile'], summary: 'Serve a foto de perfil' } },
        AvatarController.servir
    )

    // 2. DEPOIS: A rota dinâmica /:id
    fastify.get(
        '/:id',
        {
            schema: {
                tags: ['Profile'],
                summary: 'Busca um usuário pelo seu ID',
                // ...
            },
            preHandler: [fastify.authenticate, apenasAdmins],
        },
        ProfileController.buscar
    )

    // ROTA POST / (Criação)
    fastify.post(
        '/',
        {
            schema: {
                tags: ['Profile'],
                summary: 'Cria um novo usuário no sistema (vinculado à empresa do criador)',
                body: createProfileSchema.body,
            },
            // 🔒 ADICIONADO: Obrigatório estar logado para criar um perfil dentro da empresa
            preHandler: [fastify.authenticate, apenasAdmins],
            config: {
                rateLimit: {
                    max: 3,
                    timeWindow: '1 hour',
                },
            },
        },
        ProfileController.criar // Usando o método da nova classe
    )

    // ROTA GET / (Lista)
    fastify.get(
        '/',
        {
            schema: {
                tags: ['Profile'],
                summary: 'Lista todos os usuários da empresa',
            },
            preHandler: [fastify.authenticate, apenasAdmins],
        },
        ProfileController.listar
    )

    // ROTA PUT /:id (Atualização)
    fastify.put(
        '/:id',
        {
            schema: {
                tags: ['Profile'],
                summary: 'Atualiza informações de um usuário existente',
                params: profileParamsSchema.params,
                body: updateProfileSchema.body,
            },
            preHandler: [fastify.authenticate, apenasAdmins],
        },
        ProfileController.atualizar
    )

    // ROTA DELETE /:id (Deleção)
    fastify.delete(
        '/:id',
        {
            schema: {
                tags: ['Profile'],
                summary: 'Deleta um usuário pelo ID',
                params: profileParamsSchema.params,
            },
            preHandler: [fastify.authenticate, apenasAdmins],
        },
        ProfileController.excluir
    )
}

export default profileRoutes