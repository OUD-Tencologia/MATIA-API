import type { QueryInterface } from 'sequelize'
import { DataTypes } from 'sequelize'

/** Textos prontos e atalhos de peças; owner_id nulo = item da plataforma (data-model.md `text_snippets`). */
export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.createTable(
      'text_snippets',
      {
        id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
        owner_id: {
          type: DataTypes.UUID,
          allowNull: true,
          references: { model: 'profile', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        kind: { type: DataTypes.ENUM('snippet', 'shortcut'), allowNull: false },
        slug: { type: DataTypes.STRING(80), allowNull: true },
        category: { type: DataTypes.STRING(60), allowNull: false },
        title: { type: DataTypes.STRING(120), allowNull: false },
        content: { type: DataTypes.TEXT, allowNull: false },
        legal_doc_type: { type: DataTypes.STRING(30), allowNull: true },
        sort_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      },
      { transaction }
    )
    await queryInterface.sequelize.query(
      'ALTER TABLE text_snippets ADD CONSTRAINT ck_text_snippets_content_len CHECK (char_length(content) <= 20000)',
      { transaction }
    )
    // Seed idempotente: slug único entre os itens da plataforma
    await queryInterface.sequelize.query(
      'CREATE UNIQUE INDEX uq_text_snippets_platform_slug ON text_snippets (slug) WHERE owner_id IS NULL',
      { transaction }
    )
    // Título único por dono e tipo (plataforma tratada como um "dono")
    await queryInterface.sequelize.query(
      `CREATE UNIQUE INDEX uq_text_snippets_owner_kind_title
         ON text_snippets (COALESCE(owner_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, lower(title))`,
      { transaction }
    )
    await queryInterface.addIndex('text_snippets', ['owner_id', 'kind'], {
      name: 'idx_text_snippets_owner_kind',
      transaction,
    })
  })
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.dropTable('text_snippets')
  await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_text_snippets_kind"')
}
