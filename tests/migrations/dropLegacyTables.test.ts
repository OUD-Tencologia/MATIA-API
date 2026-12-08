/**
 * Spec 004 — US1 / FR-004: a migration remove as 7 tabelas legadas (data-model.md §Remoção) e não toca nas
 * tabelas em uso. Os tipos ENUM só existem no PostgreSQL; no SQLite dos testes, a remoção das tabelas basta.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import sequelize from '../helpers/registerAllModels.js'
import { LEGACY_TABLES, up } from '../../migrations/20261209100000-drop-legacy-tables.js'

const EM_USO = ['profile', 'company', 'documents', 'conversation', 'messages', 'rag_operations']

async function tabelas(): Promise<string[]> {
    return (await sequelize.getQueryInterface().showAllTables()).map((t) => String(t))
}

beforeAll(async () => {
    await sequelize.sync({ force: true })
    for (const t of LEGACY_TABLES) {
        await sequelize.query(`CREATE TABLE IF NOT EXISTS "${t}" (id INTEGER PRIMARY KEY)`)
    }
})

afterAll(async () => {
    await sequelize.sync({ force: true })
})

describe('Migration drop-legacy-tables (US1)', () => {
    it('lista exatamente as 7 tabelas de data-model.md §Remoção, relações primeiro', () => {
        expect(LEGACY_TABLES).toEqual([
            'document_tag_relation', 'document_tag_association', 'documents_tag',
            'documents_analysis', 'activity_logs', 'user_activity_logs', 'user_role',
        ])
    })

    it('remove as 7 tabelas e mantém as tabelas em uso', async () => {
        const antes = await tabelas()
        for (const t of LEGACY_TABLES) expect(antes).toContain(t)

        await up(sequelize.getQueryInterface())

        const depois = await tabelas()
        for (const t of LEGACY_TABLES) expect(depois).not.toContain(t)
        for (const t of EM_USO) expect(depois).toContain(t)
    })

    it('pode rodar de novo sem erro (IF EXISTS)', async () => {
        await expect(up(sequelize.getQueryInterface())).resolves.toBeUndefined()
    })
})
