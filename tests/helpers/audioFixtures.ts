/** Spec 007 — fábricas de áudio para os testes (SQLite sem FKs: ids soltos são aceitos). */
import { randomUUID } from 'node:crypto'
import AudioEvidence, { type AudioEvidenceCreationAttributes } from '../../src/models/AudioEvidence.js'
import AudioSegment from '../../src/models/AudioSegment.js'
import AudioSpeaker from '../../src/models/AudioSpeaker.js'
import AudioTranscript from '../../src/models/AudioTranscript.js'
import Conversation from '../../src/models/conversation.js'
import { createProfile } from './createTestProfile.js'

let seqCpf = 0
/** CPF válido e diferente a cada chamada (o CPF é único em profile). */
export function cpfValido(): string {
  seqCpf++
  const base = String(100_000_000 + ((Date.now() % 1_000_000) * 37 + seqCpf * 7919) % 899_999_999).slice(0, 9).split('').map(Number)
  const dv = (nums: number[]) => {
    const soma = nums.reduce((acc, n, i) => acc + n * (nums.length + 1 - i), 0)
    const r = (soma * 10) % 11
    return r === 10 ? 0 : r
  }
  const d1 = dv(base)
  const d2 = dv([...base, d1])
  return [...base, d1, d2].join('')
}

/** Usuário SUPER-ADMIN sem empresa, para testes que não exercitam rotas. */
export async function criarDono(): Promise<string> {
  seqCpf++
  const p = await createProfile({
    body: {
      nome: `Dono ${seqCpf}`,
      email: `dono.${seqCpf}.${Date.now()}@teste.com`,
      cpf: cpfValido(),
      telefone: `1197${String(1_000_000 + seqCpf).slice(-7)}`,
      data_nascimento: '1990-01-01',
      profile_password: 'senha12345',
      role: 'SUPER-ADMIN',
      empresa_id: null,
    },
  })
  return p.data.id as string
}

export async function criarConversa(userId: string, title = 'Conversa do áudio'): Promise<string> {
  const c = await Conversation.create({ user_id: userId, title, is_favorite: false } as any)
  return c.get('id') as string
}

export async function criarAudio(campos: Partial<AudioEvidenceCreationAttributes> = {}) {
  const id = campos.id ?? randomUUID()
  const owner = campos.owner_id ?? (await criarDono())
  const conversa = campos.conversation_id ?? (await criarConversa(owner))
  return AudioEvidence.create({
    id,
    owner_id: owner,
    company_id: null,
    conversation_id: conversa,
    original_name: 'ligacao.mp3',
    mime_type: 'audio/mpeg',
    size_bytes: 1000,
    duration_ms: 600_000,
    sha256: 'a'.repeat(64),
    storage_key: `users/${owner}/audios/${id}/original.mp3`,
    status: 'na_fila',
    ...campos,
  })
}

export interface TrechoFixture {
  start_ms: number
  end_ms?: number | null
  speaker_key?: string
  text: string
  inaudible?: boolean
}

/** Cria as versões automática e revisada (iguais) com os trechos e falantes S1/S2. */
export async function criarTranscricao(audioId: string, trechos: TrechoFixture[], opts: { revision?: number; nomes?: Record<string, string> } = {}) {
  const keys = [...new Set(trechos.map((t) => t.speaker_key ?? 'S1'))]
  for (const k of keys) {
    await AudioSpeaker.create({ audio_id: audioId, speaker_key: k, auto_label: `Falante ${k.slice(1)}`, display_name: opts.nomes?.[k] ?? null })
  }
  const ids: Record<string, string> = {}
  for (const kind of ['automatic', 'revised'] as const) {
    const t = await AudioTranscript.create({ audio_id: audioId, kind, revision: kind === 'revised' ? (opts.revision ?? 1) : 1, provider: 'gemini:teste' })
    ids[kind] = t.id
    await AudioSegment.bulkCreate(
      trechos.map((s, position) => ({
        transcript_id: t.id,
        position,
        start_ms: s.start_ms,
        end_ms: s.end_ms ?? null,
        speaker_key: s.speaker_key ?? 'S1',
        text: s.text,
        inaudible: s.inaudible ?? false,
      }))
    )
  }
  return ids as { automatic: string; revised: string }
}

/** Usuário com papel e empresa escolhidos, com token (para testes de isolamento). */
export async function criarAtor(
  app: { jwt: { sign(p: object): string } },
  role: 'SUPER-ADMIN' | 'ADMIN' | 'USER',
  companyId: string | null
) {
  seqCpf++
  const p = await createProfile({
    body: {
      nome: `Ator ${seqCpf}`,
      email: `ator.${seqCpf}.${Date.now()}@teste.com`,
      cpf: cpfValido(),
      telefone: `1196${String(1_000_000 + seqCpf).slice(-7)}`,
      data_nascimento: '1990-01-01',
      profile_password: 'senha12345',
      role,
      empresa_id: companyId,
    },
  })
  const id = p.data.id as string
  const token = app.jwt.sign({ id, empresa_id: companyId, role })
  return { id, companyId, role, token, auth: { authorization: `Bearer ${token}` } }
}
