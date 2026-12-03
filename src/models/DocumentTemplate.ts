import type { Optional } from 'sequelize'
import { DataTypes, Model } from 'sequelize'
import sequelize from '../db.js'

export type TemplateSource = 'upload' | 'builder'
export const BUILDER_LAYOUTS = ['classic', 'side_band', 'centered', 'top_band', 'footer_band'] as const
export type BuilderLayout = (typeof BUILDER_LAYOUTS)[number]

/** Fontes oferecidas no formulário: instaladas no Word e com equivalente métrico no LibreOffice. */
export const BUILDER_FONTS = ['Georgia', 'Times New Roman', 'Garamond', 'Cambria', 'Book Antiqua', 'Arial', 'Calibri', 'Verdana'] as const
export type BuilderFont = (typeof BUILDER_FONTS)[number]
export const DEFAULT_HEADING_FONT: BuilderFont = 'Georgia'
export const DEFAULT_BODY_FONT: BuilderFont = 'Arial'

/** Dados do formulário guiado (data-model.md `document_templates.builder_data`). */
export interface BuilderData {
  layout: BuilderLayout
  office_name: string
  tagline?: string
  address?: string
  phone?: string
  email?: string
  website?: string
  primary_color: string
  /** Fonte do timbre (nome, lema, contatos). Ausente = Georgia (templates antigos). */
  heading_font?: BuilderFont
  /** Fonte do texto da peça (padrão do documento). Ausente = Arial. */
  body_font?: BuilderFont
  has_logo: boolean
}

export interface DocumentTemplateAttributes {
  id: string
  owner_id: string
  name: string
  source: TemplateSource
  storage_key: string
  original_filename: string | null
  file_size: number
  has_content_marker: boolean
  builder_data: BuilderData | null
  logo_storage_key: string | null
  is_default: boolean
  created_at: Date
  updated_at: Date
}

export type DocumentTemplateCreationAttributes = Optional<
  DocumentTemplateAttributes,
  'id' | 'original_filename' | 'has_content_marker' | 'builder_data' | 'logo_storage_key' | 'is_default' | 'created_at' | 'updated_at'
>

class DocumentTemplate
  extends Model<DocumentTemplateAttributes, DocumentTemplateCreationAttributes>
  implements DocumentTemplateAttributes
{
  declare id: string
  declare owner_id: string
  declare name: string
  declare source: TemplateSource
  declare storage_key: string
  declare original_filename: string | null
  declare file_size: number
  declare has_content_marker: boolean
  declare builder_data: BuilderData | null
  declare logo_storage_key: string | null
  declare is_default: boolean
  declare created_at: Date
  declare updated_at: Date
}

DocumentTemplate.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    owner_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'profile', key: 'id' }, onDelete: 'CASCADE' },
    name: { type: DataTypes.STRING(100), allowNull: false, validate: { len: [1, 100] } },
    source: { type: DataTypes.ENUM('upload', 'builder'), allowNull: false },
    storage_key: { type: DataTypes.STRING(500), allowNull: false },
    original_filename: { type: DataTypes.STRING(255), allowNull: true },
    file_size: { type: DataTypes.INTEGER, allowNull: false },
    has_content_marker: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    builder_data: { type: DataTypes.JSONB, allowNull: true },
    logo_storage_key: { type: DataTypes.STRING(500), allowNull: true },
    is_default: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  {
    sequelize,
    tableName: 'document_templates',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    // Espelha o índice parcial da migration (também vale no SQLite dos testes)
    indexes: [{ name: 'uq_document_templates_owner_default', unique: true, fields: ['owner_id'], where: { is_default: true } }],
  }
)

export default DocumentTemplate
