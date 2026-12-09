import bcrypt from 'bcryptjs';

/**
 * Custo único do bcrypt para toda senha gravada. O login compara o hash fictício (e-mail inexistente)
 * com o mesmo custo: se houver hashes de custos diferentes, o tempo de resposta revela se o e-mail existe.
 */
export const BCRYPT_ROUNDS = 12;

export async function hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, await bcrypt.genSalt(BCRYPT_ROUNDS));
}

/** Hash gravado com outro custo (os antigos eram de 10): o login certo o refaz com BCRYPT_ROUNDS. */
export function precisaRefazerHash(hash: string): boolean {
    try {
        return bcrypt.getRounds(hash) !== BCRYPT_ROUNDS;
    } catch {
        return false;
    }
}
