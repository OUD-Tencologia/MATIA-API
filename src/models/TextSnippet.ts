import type { Optional } from 'sequelize'
import { DataTypes, Model } from 'sequelize'
import sequelize from '../db.js'

export type SnippetKind = 'snippet' | 'shortcut'

export interface TextSnippetAttributes {
  id: string
  /** null = item da plataforma (visível para todos, editável só por SUPER-ADMIN) */
  owner_id: string | null
  kind: SnippetKind
  slug: string | null
  category: string
  title: string
  content: string
  legal_doc_type: string | null
  sort_order: number
  created_at: Date
  updated_at: Date
}

export type TextSnippetCreationAttributes = Optional<
  TextSnippetAttributes,
  'id' | 'owner_id' | 'slug' | 'legal_doc_type' | 'sort_order' | 'created_at' | 'updated_at'
>

class TextSnippet extends Model<TextSnippetAttributes, TextSnippetCreationAttributes> implements TextSnippetAttributes {
  declare id: string
  declare owner_id: string | null
  declare kind: SnippetKind
  declare slug: string | null
  declare category: string
  declare title: string
  declare content: string
  declare legal_doc_type: string | null
  declare sort_order: number
  declare created_at: Date
  declare updated_at: Date
}

TextSnippet.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    owner_id: { type: DataTypes.UUID, allowNull: true, references: { model: 'profile', key: 'id' }, onDelete: 'CASCADE' },
    kind: { type: DataTypes.ENUM('snippet', 'shortcut'), allowNull: false },
    slug: { type: DataTypes.STRING(80), allowNull: true },
    category: { type: DataTypes.STRING(60), allowNull: false },
    title: { type: DataTypes.STRING(120), allowNull: false },
    content: { type: DataTypes.TEXT, allowNull: false, validate: { len: [1, 20000] } },
    legal_doc_type: { type: DataTypes.STRING(30), allowNull: true },
    sort_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'text_snippets', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' }
)

export default TextSnippet
