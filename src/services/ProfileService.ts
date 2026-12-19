import { AudioEvidenceService } from './audio/AudioEvidenceService.js';
import { UserRepository } from '../repositories/UserRepository.js';
import type { CreateUserDTO, UpdateUserDTO, UserResponseDTO } from '../dtos/UserDTO.js';
import { UserNotFoundError, DuplicateEmailError, ForbiddenError } from '../errors/errors.js';
import Profile from '../models/profile.js';
import { hashPassword } from '../utils/password.js'
import { MinioService } from './Minioservice.js';
import { Logger } from '../utils/logger.js';

const log = new Logger();

/**
 * Contadores de consumo só mudam pelos fluxos de IA, uma vez por operação (spec 003, FR-014):
 * nunca por cadastro ou edição de perfil.
 */
/** Só SUPER-ADMIN atribui o papel SUPER-ADMIN (um ADMIN não promove ninguém, nem a si mesmo, além de ADMIN). */
function exigirPodeAtribuirPapel(papelDeQuemFaz: string, papelNovo: string | undefined) {
    if (papelNovo === 'SUPER-ADMIN' && papelDeQuemFaz !== 'SUPER-ADMIN') {
        throw new ForbiddenError('Só o super administrador pode atribuir o papel de super administrador.');
    }
}

function semContadores<T extends object>(data: T): T {
    const { total_consultas, total_tokens, total_custo_brl, consultas_custo_pendente, ...resto } = data as Record<string, unknown>;
    void total_consultas; void total_tokens; void total_custo_brl; void consultas_custo_pendente;
    return resto as T;
}

export class ProfileService {

    private static mapToResponseDTO(user: Profile): UserResponseDTO {
        const data = user.get({ plain: true }) as any;

        return {
            id: data.id,
            nome: data.nome,
            email: data.email,
            cpf: data.cpf,
            telefone: data.telefone,
            avatar_url: data.avatar_url ?? undefined,
            empresa_id: data.empresa_id,
            area_juridica: data.area_juridica ?? 'Geral',
            permissoes: data.permissoes,
            role: data.role as 'SUPER-ADMIN' | 'ADMIN' | 'USER',
            status: data.status as 'ativo' | 'inativo',
            data_nascimento: data.data_nascimento ? new Date(data.data_nascimento) : new Date(),
            creation_time: data.creation_time || data.createdAt || new Date(),
            updated_at: data.updated_at || data.updatedAt || null,
            ultimo_acesso: data.ultimo_acesso ?? null,
            primeiro_acesso: data.primeiro_acesso,
            total_consultas: data.total_consultas || 0,
            total_tokens: Number(data.total_tokens) || 0, // Garante que BigInt vire Number para o JSON
            // Soma só dos custos conhecidos; as consultas com custo ainda desconhecido são contadas à parte
            total_custo_brl: Number(data.total_custo_brl) || 0,
            consultas_custo_pendente: Number(data.consultas_custo_pendente) || 0,
            two_factor_enabled: !!data.two_factor_enabled,
            docx_skip_confirmation: !!data.docx_skip_confirmation
        };
    }



    /**
     * 🔍 BUSCAR POR ID (🌟 Injetado role e tipagem null)
     */
    static async buscarPorId(id: string, role: string, empresaId: string | null): Promise<UserResponseDTO> {
        const usuario = await UserRepository.findByIdAndEmpresa(id, role, empresaId);
        if (!usuario) throw new UserNotFoundError();

        return this.mapToResponseDTO(usuario);
    }

    /**
     * 🔍 LISTAR POR EMPRESA (🌟 Agora usa o findAllUsers com Raio-X)
     */
    static async listarPorEmpresa(role: string, empresaId: string | null): Promise<UserResponseDTO[]> {
        const usuarios = await UserRepository.findAllUsers(role, empresaId);
        return usuarios.map(u => this.mapToResponseDTO(u));
    }

    /**
     * ➕ CADASTRAR
     */
    static async cadastrar(data: CreateUserDTO, empresaIdLogada: string | null, papelDeQuemFaz: string): Promise<UserResponseDTO> {
        data = semContadores(data);
        exigirPodeAtribuirPapel(papelDeQuemFaz, data.role);
        const emailExiste = await UserRepository.findByEmail(data.email);
        if (emailExiste) throw new DuplicateEmailError(data.email);

        const hashedPassword = await hashPassword(data.profile_password!);

        const novoUsuario = await UserRepository.create({
            ...data,
            profile_password: hashedPassword,
            empresa_id: empresaIdLogada
        });

        return this.mapToResponseDTO(novoUsuario);
    }

    /**
     * 📝 ATUALIZAR (🌟 Injetado role e tipagem null)
     */
    static async atualizar(id: string, role: string, empresaId: string | null, data: UpdateUserDTO): Promise<UserResponseDTO> {
        data = semContadores(data);
        exigirPodeAtribuirPapel(role, data.role);
        if (data.profile_password) {
            data.profile_password = await hashPassword(data.profile_password);
        }

        // Spec 005: inativar encerra a sessão renovável (o acesso em curso expira em até 15 min)
        if (data.status === 'inativo') {
            (data as UpdateUserDTO & { refresh_token?: string | null }).refresh_token = null;
        }

        const atualizado = await UserRepository.update(id, role, empresaId, data);
        if (!atualizado) throw new UserNotFoundError();

        return this.mapToResponseDTO(atualizado);
    }

    /**
     * 🗑️ EXCLUIR (🌟 Injetado role e tipagem null)
     */
    static async excluir(id: string, role: string, empresaId: string | null): Promise<void> {
        // Mesmo escopo da exclusão: ADMIN só alcança usuários da própria empresa
        const usuario = await UserRepository.findByIdAndEmpresa(id, role, empresaId);
        if (!usuario) throw new UserNotFoundError();

        // FR-037: arquivos primeiro (templates, assinatura, documentos gerados, foto e PDFs do chat).
        // Se o armazenamento falhar, a exclusão para aqui e pode ser repetida, sem deixar órfãos.
        const empresaDoUsuario = usuario.get('empresa_id') as string | null;
        const prefixos = [
            `users/${id}/`,
            `avatars/${id}/`,
            // PDFs do chat: pdfs/{empresa ou super-admin}/{usuário}/ (pasta da época em que foram gerados)
            `pdfs/super-admin/${id}/`,
            ...(empresaDoUsuario ? [`pdfs/${empresaDoUsuario}/${id}/`] : []),
        ];
        let removidos = 0;
        for (const prefixo of prefixos) removidos += await MinioService.deletePrefix(prefixo);

        // Spec 007: áudios de prova — tira as transcrições do RAG e apaga versões, análises e jobs
        await AudioEvidenceService.removeAllForOwner(id);

        // Registros: templates, assinatura, textos prontos e documentos saem em cascata (R14)
        const rows = await UserRepository.delete(id, role, empresaId);
        if (rows === 0) throw new UserNotFoundError();
        log.info('[ProfileService] Usuário excluído com seus arquivos', { userId: id, files: removidos });
    }

    /**
     * 👤 BUSCAR MEU PERFIL (🌟 Injetado role e tipagem null)
     */
    static async obterMeuPerfil(userId: string): Promise<UserResponseDTO> {
        // Usamos o findProfileData que criamos no UserRepository
        const usuario = await UserRepository.findProfileData(userId);
        if (!usuario) throw new UserNotFoundError();

        return this.mapToResponseDTO(usuario);
    }

    /** Spec 001: preferência "não perguntar novamente" ao gerar Word (PATCH /me/document-preferences). */
    static async atualizarPreferenciasDocumento(userId: string, skipConfirmation: boolean): Promise<{ skip_confirmation: boolean }> {
        const ok = await UserRepository.setDocxSkipConfirmation(userId, skipConfirmation);
        if (!ok) throw new UserNotFoundError();
        return { skip_confirmation: skipConfirmation };
    }
}
