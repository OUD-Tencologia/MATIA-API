import type { Optional } from 'sequelize'
import { DataTypes, Model } from 'sequelize'
import sequelize from '../db.js'

export interface UserSignatureAttributes {
  id: string
  owner_id: string
  display_name: string
  qualification: string
  oab_number: string
  oab_uf: string
  city: string | null
  closing_text: string | null
  image_storage_key: string | null
  created_at: Date
  updated_at: Date
}

export type UserSignatureCreationAttributes = Optional<
  UserSignatureAttributes,
  'id' | 'city' | 'closing_text' | 'image_storage_key' | 'created_at' | 'updated_at'
>

class UserSignature
  extends Model<UserSignatureAttributes, UserSignatureCreationAttributes>
  implements UserSignatureAttributes
{
  declare id: string
  declare owner_id: string
  declare display_name: string
  declare qualification: string
  declare oab_number: string
  declare oab_uf: string
  declare city: string | null
  declare closing_text: string | null
  declare image_storage_key: string | null
  declare created_at: Date
  declare updated_at: Date
}

UserSignature.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: false,
      unique: true,
      references: { model: 'profile', key: 'id' },
      onDelete: 'CASCADE',
    },
    display_name: { type: DataTypes.STRING(120), allowNull: false },
    qualification: { type: DataTypes.STRING(80), allowNull: false },
    oab_number: { type: DataTypes.STRING(10), allowNull: false },
    oab_uf: { type: DataTypes.CHAR(2), allowNull: false },
    city: { type: DataTypes.STRING(80), allowNull: true },
    closing_text: { type: DataTypes.STRING(200), allowNull: true },
    image_storage_key: { type: DataTypes.STRING(500), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { sequelize, tableName: 'user_signatures', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' }
)

export default UserSignature
