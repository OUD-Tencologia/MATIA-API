/** Spec 007 — migration create-audio-evidence: cria tabelas e colunas, roda de novo sem erro, o down desfaz. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import sequelize from '../helpers/registerAllModels.js'
import { down, up } from '../../migrations/20261219100000-create-audio-evidence.js'

const TABELAS = [
  'audio_evidences',
  'audio_speakers',
  'audio_transcripts',
  'audio_segments',
  'audio_analyses',
  'audio_jobs',
  'audio_terms_acceptances',
  'audio_evidence_events',
]

const qi = () => sequelize.getQueryInterface()
const tabelas = async () => ((await qi().showAllTables()) as string[]).map(String)
const colunas = async (t: string) => Object.keys(await qi().describeTable(t))

beforeAll(async () => {
  await sequelize.sync({ force: true })
  // Parte do estado de antes da spec 007 (o sync já criou tudo pelos models)
  await down(qi())
})
afterAll(async () => {
  await sequelize.sync({ force: true })
})

describe('Migration create-audio-evidence', () => {
  it('down deixou o banco como antes da spec 007', async () => {
    const t = await tabelas()
    for (const nome of TABELAS) expect(t).not.toContain(nome)
    expect(await colunas('documents')).not.toContain('audio_evidence_id')
    expect(await colunas('generated_documents')).not.toContain('audio_evidence_id')
  })

  it('up cria as tabelas, colunas e índices; rodar de novo não dá erro', async () => {
    await up(qi())
    await up(qi())
    const t = await tabelas()
    for (const nome of TABELAS) expect(t).toContain(nome)
    expect(await colunas('documents')).toContain('audio_evidence_id')
    expect(await colunas('generated_documents')).toContain('audio_evidence_id')
    expect(await colunas('audio_evidences')).toEqual(expect.arrayContaining(['sha256', 'storage_key', 'duration_ms', 'status']))
    const indices = ((await qi().showIndex('audio_jobs')) as Array<{ name: string }>).map((i) => i.name)
    expect(indices).toContain('uq_audio_jobs_active_transcription')
  })

  it('down remove tudo', async () => {
    await down(qi())
    const t = await tabelas()
    for (const nome of TABELAS) expect(t).not.toContain(nome)
    expect(await colunas('documents')).not.toContain('audio_evidence_id')
  })
})
