import { Op } from 'sequelize'; // 🌟 IMPORTANTE: Importação dos operadores do Sequelize
import type { Transaction } from 'sequelize';
import Profile from '../models/profile.js';
import type { ProfileAttributes, ProfileCreationAttributes } from '../models/profile.js';
import type { CreateUserDTO, UpdateUserDTO } from '../dtos/UserDTO.js';

export class UserRepository {

    // 1. 🌟 LISTAGEM INTELIGENTE (Raio-X do SUPER-ADMIN)
    static async findAllUsers(role: string, empresaId: string | null): Promise<Profile[]> {
        const queryWhere: any = {};

        if (role !== 'SUPER-ADMIN') {
            // Se não for o dono do sistema, tranca o usuário na própria empresa
            queryWhere.empresa_id = empresaId;
            // E garante que ele nunca veja quem são os SUPER-ADMINS
            queryWhere.role = { [Op.ne]: 'SUPER-ADMIN' };
        }

        return await Profile.findAll({
            where: queryWhere,
            order: [['nome', 'ASC']]
        });
    }

    // 2. 🌟 BUSCA POR ID INTELIGENTE
    static async findByIdAndEmpresa(id: string, role: string, empresaId: string | null): Promise<Profile | null> {
        const queryWhere: any = { id };

        if (role !== 'SUPER-ADMIN') {
            queryWhere.empresa_id = empresaId;
        }

        return await Profile.findOne({
            where: queryWhere
        });
    }

    static async findByEmail(email: string): Promise<Profile | null> {
        // O .unscoped() força o Sequelize a ignorar o "exclude" do Model
        return await Profile.unscoped().findOne({
            where: { email }
        });
    }

    static async create(data: CreateUserDTO, transaction?: Transaction): Promise<Profile> {
        const dataNascimento = data.data_nascimento ? new Date(data.data_nascimento) : null;

        const profileData = {
            ...data,
            telefone: data.telefone?.trim() || null,
            data_nascimento: dataNascimento,
            profile_password: data.profile_password,
            empresa_id: data.empresa_id
        };

        return await Profile.create(profileData as any, {
            transaction,
            returning: true
        });
    }

    // 3.UPDATE INTELIGENTE
    static async update(id: string, role: string, empresaId: string | null, data: UpdateUserDTO): Promise<Profile | null> {
        const updatePayload: any = { ...data };

        if (data.data_nascimento) {
            updatePayload.data_nascimento = new Date(data.data_nascimento);
        }
        if ('telefone' in data) {
            updatePayload.telefone = data.telefone?.trim() || null;
        }

        const queryWhere: any = { id };

        if (role !== 'SUPER-ADMIN') {
            queryWhere.empresa_id = empresaId;
        }

        const [affectedRows] = await Profile.update(updatePayload, {
            where: queryWhere
        });

        if (affectedRows === 0) return null;
        return this.findByIdAndEmpresa(id, role, empresaId);
    }

    static async findByIdForAuth(id: string): Promise<Profile | null> {
        return await Profile.unscoped().findOne({
            where: { id }
        });
    }

    // 4. 🌟 DELETE INTELIGENTE
    static async delete(id: string, role: string, empresaId: string | null): Promise<number> {
        const queryWhere: any = { id };

        if (role !== 'SUPER-ADMIN') {
            queryWhere.empresa_id = empresaId;
        }

        return await Profile.destroy({
            where: queryWhere
        });
    }

    static async updateLastAccess(id: string): Promise<void> {
        await Profile.update(
            { ultimo_acesso: new Date() },
            { where: { id } }
        );
    }

    // 5. 🌟 BUSCA DESCOBERTA (2FA e Permissões) INTELIGENTE
    static async findById(id: string, role: string, empresaId: string | null) {
        const queryWhere: any = { id };
        if (role !== 'SUPER-ADMIN') queryWhere.empresa_id = empresaId;

        return await Profile.unscoped().findOne({
            where: queryWhere
        });
    }

    static async findByIdWithSecret(id: string, role: string, empresaId: string | null) {
        const queryWhere: any = { id };
        if (role !== 'SUPER-ADMIN') queryWhere.empresa_id = empresaId;

        return await Profile.unscoped().findOne({
            where: queryWhere,
            attributes: { include: ['two_factor_secret'] }
        });
    }

    static async updateRefreshToken(id: string, role: string, empresaId: string | null, token: string | null): Promise<void> {
        const queryWhere: any = { id };

        // Se não for super-admin, aplica a busca por id da empresa
        if (role !== 'SUPER-ADMIN') {
            queryWhere.empresa_id = empresaId;
        }

        await Profile.update(
            { refresh_token: token } as any,
            { where: queryWhere }
        );
    }

    // AUTENTICAÇÃO E SEGURANÇA INTELIGENTE
    static async updatePasswordAndFirstAccess(id: string, newHashedPassword: string): Promise<void> {
        await Profile.update(
            {
                profile_password: newHashedPassword,
                primeiro_acesso: false // 🔓 Libera o usuário do "modo primeiro acesso"
            } as any,
            { where: { id } }
        );
    }

    static async findProfileData(id: string): Promise<Profile | null> {
        // Retorna os dados para o componente "Meu Perfil" do Angular
        return await Profile.findOne({
            where: { id },
            attributes: [
                'id', 'nome', 'email', 'role', 'cpf', 'telefone',
                'data_nascimento', 'area_juridica', 'status',
                'creation_time', 'ultimo_acesso', 'two_factor_enabled',
                'total_consultas', 'total_tokens', 'total_custo_brl', // <--- Campos vitais
                'docx_skip_confirmation', 'avatar_url'
            ]
        });
    }

    // ATUALIZAÇÃO DE ESTATÍSTICAS (Tokens e Custos)
    static async updateStats(id: string, tokens: number, custoBrl: number): Promise<void> {
        await Profile.increment(
            {
                total_tokens: tokens,
                total_custo_brl: custoBrl,
                total_consultas: 1
            },
            {
                where: { id },
                // Atualizamos também o último acesso para manter o perfil "vivo"
                silent: false
            }
        );
        // Atualiza a data de último acesso simultaneamente
        await this.updateLastAccess(id);
    }

    // Spec 001: preferência "não perguntar novamente" ao gerar Word
    static async getDocxSkipConfirmation(id: string): Promise<boolean> {
        const perfil = await Profile.findOne({ where: { id }, attributes: ['docx_skip_confirmation'] })
        return !!perfil?.get('docx_skip_confirmation')
    }

    static async setDocxSkipConfirmation(id: string, valor: boolean): Promise<boolean> {
        const [linhas] = await Profile.update({ docx_skip_confirmation: valor }, { where: { id } })
        return linhas > 0
    }
}
