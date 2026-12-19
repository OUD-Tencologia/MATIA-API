/** Spec 007, T056 — exportação da degravação (FR-020 a FR-022, research R13). */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

import type { FastifyInstance } from 'fastify'
import sequelize from './helpers/registerAllModels.js'
import { createActors, type Actors } from './helpers/authTokens.js'
import { minioStore } from './helpers/minioMock.js'
import { inspectDocx } from './helpers/docxInspect.js'
import { BASE, aceitarTermo, buildAudioApp, enviar, novaConversa } from './helpers/audioApp.js'
import { criarTranscricao } from './helpers/audioFixtures.js'
import { wav } from './helpers/audioFiles.js'
import AudioEvidence from '../src/models/AudioEvidence.js'
import AudioEvidenceEvent from '../src/models/AudioEvidenceEvent.js'
import DocumentTemplate from '../src/models/DocumentTemplate.js'
import GeneratedDocument from '../src/models/GeneratedDocument.js'
import UserSignature from '../src/models/UserSignature.js'
import { GeneratedDocumentService } from '../src/services/GeneratedDocumentService.js'
import { buildDegravacaoMarkdown, escapeMarkdown } from '../src/services/audio/DegravacaoService.js'

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'docx')
let app: FastifyInstance
let atores: Actors
let seed = 1

beforeAll(async () => {
  await sequelize.sync({ force: true })
  app = await buildAudioApp()
  atores = await createActors(app)
  await aceitarTermo(atores.userA.id)
})
afterAll(async () => {
  await app.close()
  await sequelize.close()
})

async function audio(status: 'pronto_para_revisao' | 'revisado') {
  const conversa = await novaConversa(atores.userA.id, atores.userA.companyId)
  const r = await enviar(app, atores.userA.auth, conversa, { buffer: wav(1, 8000, seed++), filename: 'ligacao-cobranca.wav' })
  const id = r.json().data.id as string
  await criarTranscricao(
    id,
    [
      { start_ms: 0, speaker_key: 'S1', text: 'Alô?' },
      { start_ms: 130_000, speaker_key: 'S2', text: 'Eu paguei *tudo* em março.' },
      { start_ms: 140_000, speaker_key: 'S2', text: '', inaudible: true },
    ],
    { nomes: { S2: 'Cliente — João' } }
  )
  await AudioEvidence.update(
    { status, transcribed_by: 'gemini:gemini-2.5-flash', reviewed_by: atores.userA.id, review_completed_at: new Date(), last_reviewed_at: new Date('2026-12-19T15:30:00Z') },
    { where: { id } }
  )
  return id
}

const exportar = (id: string, payload: object = {}) => app.inject({ method: 'POST', url: `${BASE}/${id}/degravacao`, headers: atores.userA.auth, payload })

describe('markdown da degravação', () => {
  it('escapa o texto do usuário (sem virar formatação, tabela ou título)', () => {
    expect(escapeMarkdown('# a | b *c*')).toBe('\\# a \\| b \\*c\\*')
    expect(escapeMarkdown('1. item')).toBe('1\\. item')
  })

  it('traz dados do arquivo, hash, falantes renomeados, trechos minutados e a nota de IA + revisão', () => {
    const md = buildDegravacaoMarkdown({
      originalName: 'ligacao.mp3',
      durationMs: 3_725_000,
      sizeBytes: 12_345_678,
      uploadedAt: new Date('2026-12-19T13:00:00Z'),
      sha256: 'c'.repeat(64),
      transcribedBy: 'gemini:gemini-2.5-flash',
      reviewerName: 'Ana Souza',
      reviewedAt: new Date('2026-12-19T15:30:00Z'),
      speakers: [
        { speaker_key: 'S1', auto_label: 'Falante 1', display_name: null },
        { speaker_key: 'S2', auto_label: 'Falante 2', display_name: 'Cliente' },
      ],
      segments: [
        { start_ms: 0, speaker_key: 'S1', text: 'Alô?', inaudible: false },
        { start_ms: 130_000, speaker_key: 'S2', text: '', inaudible: true },
      ],
    })
    expect(md).toContain('| Nome do arquivo | ligacao.mp3 |')
    expect(md).toContain('| Duração | 01:02:05 |')
    expect(md).toContain('12.345.678 bytes')
    expect(md).toContain('19/12/2026')
    expect(md).toContain(`| Hash SHA-256 do arquivo original | ${'c'.repeat(64)} |`)
    expect(md).toContain('- Falante 2: Cliente')
    expect(md).toContain('**[00:00:00] Falante 1:** Alô?')
    expect(md).toContain('**[00:02:10] Cliente:** \\[inaudível\\]')
    expect(md).toMatch(/inteligência artificial \(gemini:gemini-2\.5-flash\) e revisada por Ana Souza em 19\/12\/2026/)
  })
})

describe('POST /:id/degravacao', () => {
  it('antes de concluir a revisão → 409 REVIEW_REQUIRED', async () => {
    const id = await audio('pronto_para_revisao')
    const r = await exportar(id)
    expect(r.statusCode).toBe(409)
    expect(r.json().error.code).toBe('REVIEW_REQUIRED')
  })

  it('sem template e sem assinatura: Modelo MATIA com used_default_layout=true; registro e evento', async () => {
    const id = await audio('revisado')
    const r = await exportar(id)
    expect(r.statusCode).toBe(201)
    const d = r.json().data
    expect(d.used_default_layout).toBe(true)
    expect(d.document).toMatchObject({ legal_doc_type: 'degravacao', title: 'Degravação - ligacao-cobranca', template_name_snapshot: 'Modelo MATIA', included_signature: false })
    expect(d.download_url).toBeTruthy()
    const gerado = (await GeneratedDocument.findByPk(d.document.id))!
    expect(gerado.audio_evidence_id).toBe(id)
    expect(gerado.source_message_id).toBeNull()
    const docx = inspectDocx(minioStore.get(gerado.storage_key)!.buffer)
    expect(docx.text).toContain('Cliente — João')
    expect(docx.text).toContain('[00:02:10]')
    expect(docx.text).toContain('Eu paguei *tudo* em março.')
    expect(docx.text).toContain('[inaudível]')
    const a = (await AudioEvidence.findByPk(id))!
    expect(docx.text).toContain(a.sha256)
    expect(await AudioEvidenceEvent.findOne({ where: { audio_id: id, event: 'degravacao_exported' } })).toMatchObject({
      meta: { generated_document_id: d.document.id },
    })
  })

  it('usa o template padrão e a assinatura do usuário quando existem', async () => {
    const key = `users/${atores.userA.id}/templates/padrao.docx`
    minioStore.set(key, { buffer: readFileSync(path.join(fixtures, 'letterhead.docx')), contentType: 'x' })
    await DocumentTemplate.create({ owner_id: atores.userA.id, name: 'Silva Advocacia', source: 'upload', storage_key: key, file_size: 1, is_default: true })
    await UserSignature.create({ owner_id: atores.userA.id, display_name: 'Ana Souza', qualification: 'Advogada', oab_number: '215876', oab_uf: 'sp', city: 'Florianópolis' })
    const id = await audio('revisado')
    const r = await exportar(id, { title: 'Degravação da ligação de cobrança' })
    const d = r.json().data
    expect(d.used_default_layout).toBe(false)
    expect(d.document).toMatchObject({ template_name_snapshot: 'Silva Advocacia', included_signature: true, title: 'Degravação da ligação de cobrança' })
    const docx = inspectDocx(minioStore.get(`users/${atores.userA.id}/generated/${d.document.id}.docx`)!.buffer)
    expect(docx.text).toContain('OAB nº 215876/SP')
  })

  it('aparece em "Meus Documentos" com o filtro legal_doc_type=degravacao', async () => {
    const r = await GeneratedDocumentService.list(atores.userA.id, { legal_doc_type: 'degravacao' })
    expect(r.total).toBeGreaterThanOrEqual(2)
    expect(r.items.every((i) => i.legal_doc_type === 'degravacao')).toBe(true)
  })

  it('a degravação sobrevive à exclusão do áudio', async () => {
    const id = await audio('revisado')
    const docId = (await exportar(id)).json().data.document.id
    await app.inject({ method: 'DELETE', url: `${BASE}/${id}`, headers: atores.userA.auth })
    const g = (await GeneratedDocument.findByPk(docId))!
    expect(g).not.toBeNull()
    expect(g.audio_evidence_id).toBeNull()
  })
})
