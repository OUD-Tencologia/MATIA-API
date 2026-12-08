export interface PermissaoDTO {
    label: string;
    ativo: boolean;
}

export interface CreateUserDTO {
    nome: string;
    email: string;
    cpf: string;
    telefone: string;
    data_nascimento: Date | string;
    profile_password?: string; // Senha temporária no cadastro
    role: 'SUPER-ADMIN' | 'ADMIN' | 'USER';
    empresa_id: string | null; // Null apenas para Super Admins
    area_juridica?: string;
    status?: 'ativo' | 'inativo';
    permissoes?: PermissaoDTO[] | null;
    avatar_url?: string | null;
    primeiro_acesso?: boolean;
    total_consultas?: number;
    total_tokens?: number;
    total_custo_brl?: number;
}

export interface UpdateUserDTO extends Partial<Omit<CreateUserDTO, 'empresa_id' | 'cpf'>> {
    // CPF e empresa_id geralmente não mudam após a criação por segurança
}

export interface UserResponseDTO extends Omit<CreateUserDTO, 'profile_password'> {
    id: string;
    creation_time: Date;
    updated_at: Date | null;
    ultimo_acesso: Date | null;
    primeiro_acesso: boolean;
    total_consultas: number;
    total_tokens: number;
    total_custo_brl: number;
    /** Consultas cujo custo o RAG ainda não informou (fora de total_custo_brl) — spec 003 */
    consultas_custo_pendente: number;
    two_factor_enabled: boolean;
    /** Spec 001: gerar o Word direto, sem a janela de confirmação */
    docx_skip_confirmation: boolean;
}