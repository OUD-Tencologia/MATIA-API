import type { FastifyInstance } from 'fastify'
import { CompanyController } from '../controllers/companyController.js'
import { authorize } from '../middleware/authorize.js'
import {
    createCompanySchema,
    updateCompanySchema,
    companyParamsSchema,
} from '../schemas/companySchema.js'

/**
 * Spec 005 (contracts/api.md A.1): criar, editar e excluir só SUPER-ADMIN; listar e ver com login, e o
 * service limita à própria empresa para ADMIN e USER. A autenticação roda em `onRequest`, antes da
 * validação do corpo: sem login a resposta é 401, nunca 400.
 */
const companyRoutes = async (fastify: FastifyInstance) => {
    const apenasSuperAdmin = authorize('SUPER-ADMIN')

    fastify.post(
        '/',
        {
            schema: {
                tags: ['Company'],
                summary: 'Cria uma nova empresa e seu primeiro Administrador (só SUPER-ADMIN)',
                body: createCompanySchema.body,
            },
            onRequest: [apenasSuperAdmin],
        },
        CompanyController.registrar
    )

    fastify.get(
        '/:id',
        {
            schema: {
                tags: ['Company'],
                summary: 'Busca uma empresa pelo ID',
                description: 'SUPER-ADMIN: qualquer empresa. ADMIN: só a própria (dados completos). USER: só a própria, com `id` e `name`. Outra empresa → 404.',
                params: companyParamsSchema.params,
            },
            onRequest: [fastify.authenticate],
        },
        CompanyController.buscar
    )

    fastify.get(
        '/',
        {
            schema: {
                tags: ['Company'],
                summary: 'Lista as empresas visíveis para quem pede',
                description: 'SUPER-ADMIN: todas. ADMIN: só a própria (dados completos). USER: só a própria, com `id` e `name`. Sem empresa: lista vazia.',
            },
            onRequest: [fastify.authenticate],
        },
        CompanyController.listar
    )

    fastify.put(
        '/:id',
        {
            schema: {
                tags: ['Company'],
                summary: 'Atualiza uma empresa existente (só SUPER-ADMIN)',
                params: companyParamsSchema.params,
                body: updateCompanySchema.body,
            },
            onRequest: [apenasSuperAdmin],
        },
        CompanyController.atualizar
    )

    fastify.delete(
        '/:id',
        {
            schema: {
                tags: ['Company'],
                summary: 'Deleta uma empresa pelo ID, com cascata para os usuários (só SUPER-ADMIN)',
                params: companyParamsSchema.params,
            },
            onRequest: [apenasSuperAdmin],
        },
        CompanyController.excluir
    )
}

export default companyRoutes