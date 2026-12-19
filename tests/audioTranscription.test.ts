/** Spec 007, T024 — transcrição: janelas, junção, provedores e falhas (sem rede: SDKs mockados). */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/Minioservice.js', async () => (await import('./helpers/minioMock.js')).minioModuleMock)

const gemini = vi.hoisted(() => ({
  upload: vi.fn(),
  get: vi.fn(),
  del: vi.fn(),
  generate: vi.fn(),
}))
vi.mock('@google/genai', async (orig) => {
  const real = await orig<typeof import('@google/genai')>()
  return {
    ...real,
    // function (não arrow): o código chama com `new`
    GoogleGenAI: vi.fn(function () {
      return { files: { upload: gemini.upload, get: gemini.get, delete: gemini.del }, models: { generateContent: gemini.generate } }
    }),
  }
})
const openai = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock('openai', async (orig) => {
  const real = await orig<typeof import('openai')>()
  return { ...real, default: vi.fn(function () {
      return { audio: { transcriptions: { create: openai.create } } }
    }) }
})

import sequelize from './helpers/registerAllModels.js'
import { minioStore } from './helpers/minioMock.js'
import { criarAudio } from './helpers/audioFixtures.js'
import AudioEvidence from '../src/models/AudioEvidence.js'
import AudioJob from '../src/models/AudioJob.js'
import AudioSpeaker from '../src/models/AudioSpeaker.js'
import { AudioJobRepository } from '../src/repositories/AudioJobRepository.js'
import { AudioTranscriptRepository } from '../src/repositories/AudioTranscriptRepository.js'
import { TranscriptionService, type Provedor } from '../src/services/TranscriptionService.js'
import { AudioWorker } from '../src/services/audio/AudioWorker.js'
import { AudioTranscriptionJob } from '../src/services/audio/AudioTranscriptionService.js'
import { buildWindows, mergeWindows, parseWindowResponse } from '../src/services/audio/transcriptionEngine.js'

const CHAVE_GEMINI = 'AIzaSyTESTE-chave-secreta-gemini-0000'
const CHAVE_OPENAI = 'sk-teste-chave-secreta-openai-0000'

let provedores: Provedor[] = []

beforeAll(async () => {
  await sequelize.sync({ force: true })
  vi.spyOn(TranscriptionService, 'provedores').mockImplementation(async () => provedores)
})
afterAll(async () => {
  await sequelize.close()
})
beforeEach(() => {
  vi.clearAllMocks()
  AudioWorker.resetForTests()
  AudioWorker.register('transcription', AudioTranscriptionJob)
  gemini.upload.mockResolvedValue({ name: 'files/abc', uri: 'https://gemini/files/abc', state: 'ACTIVE' })
  gemini.del.mockResolvedValue({})
  process.env['AUDIO_WINDOW_SECONDS'] = '900'
})

async function audioNaFila(campos: Partial<Parameters<typeof criarAudio>[0]> = {}) {
  const audio = await criarAudio({ size_bytes: 1000, duration_ms: 600_000, ...campos })
  minioStore.set(audio.storage_key, { buffer: Buffer.alloc(1000, 1), contentType: audio.mime_type })
  await AudioJobRepository.enqueue({ audioId: audio.id, kind: 'transcription' })
  return audio
}

const respostaJanela = (obj: object) => ({ text: JSON.stringify(obj) })

describe('motor de janelas (funções puras)', () => {
  it('janelas de 15 min com 10 s de sobreposição', () => {
    const j = buildWindows(40 * 60_000, 900, 10)
    expect(j).toHaveLength(3)
    expect(j[0]).toMatchObject({ startMs: 0, endMs: 900_000, boundaryMs: 0 })
    expect(j[1]).toMatchObject({ startMs: 890_000, endMs: 1_800_000, boundaryMs: 900_000 })
    expect(j[2]).toMatchObject({ startMs: 1_790_000, endMs: 2_400_000 })
  })

  it('lê tempos absolutos, normaliza falantes, marca inaudível e descarta tempo fora da janela', () => {
    const janela = buildWindows(1_800_000, 900, 10)[1]!
    const r = parseWindowResponse(
      {
        language: 'pt',
        segments: [
          { start: '00:15:20', end: '00:15:25', speaker: 'Speaker 2', text: ' Eu paguei. ', inaudible: false },
          { start: '00:16:00', speaker: 'S1', text: '[inaudível]', inaudible: true },
          { start: '00:02:00', speaker: 'S1', text: 'fora da janela', inaudible: false },
          { start: '00:17:00', speaker: 'S1', text: '', inaudible: false },
        ],
      },
      janela
    )
    expect(r.language).toBe('pt')
    expect(r.segments).toEqual([
      { start_ms: 920_000, end_ms: 925_000, speaker_key: 'S2', text: 'Eu paguei.', inaudible: false },
      { start_ms: 960_000, end_ms: null, speaker_key: 'S1', text: '', inaudible: true },
    ])
  })

  it('deduplica a fala repetida na sobreposição', () => {
    const [j0, j1] = buildWindows(1_800_000, 900, 10)
    const r = mergeWindows(
      [
        { window: j0!, segments: [{ start_ms: 895_000, end_ms: null, speaker_key: 'S1', text: 'Vou pagar amanhã.', inaudible: false }] },
        {
          window: j1!,
          segments: [
            { start_ms: 896_500, end_ms: null, speaker_key: 'S1', text: 'vou pagar amanhã', inaudible: false },
            { start_ms: 905_000, end_ms: null, speaker_key: 'S2', text: 'Combinado.', inaudible: false },
          ],
        },
      ],
      1_800_000
    )
    expect(r.map((s) => s.text)).toEqual(['Vou pagar amanhã.', 'Combinado.'])
  })
})

describe('job de transcrição', () => {
  it('Gemini em janelas: tempos absolutos, falantes coerentes, progresso e pronto_para_revisao', async () => {
    provedores = [{ tipo: 'gemini', apiKey: CHAVE_GEMINI }]
    process.env['AUDIO_WINDOW_SECONDS'] = '300'
    gemini.generate
      .mockResolvedValueOnce(respostaJanela({ language: 'pt', segments: [{ start: '00:00:05', speaker: 'S1', text: 'Alô, é o João?', inaudible: false }] }))
      .mockResolvedValueOnce(respostaJanela({ segments: [{ start: '00:05:30', speaker: 'S2', text: 'Sim, eu paguei.', inaudible: false }] }))
    const audio = await audioNaFila()
    const progresso = vi.spyOn(AudioJobRepository, 'heartbeat')

    await AudioWorker.drain()

    const a = (await AudioEvidence.findByPk(audio.id))!
    expect(a.status).toBe('pronto_para_revisao')
    expect(a).toMatchObject({ detected_language: 'pt', diarization: true })
    expect(a.transcribed_by).toMatch(/^gemini:/)
    expect(gemini.generate).toHaveBeenCalledTimes(2)
    // a 2ª janela recebe os falantes já vistos
    const prompt2 = JSON.stringify(gemini.generate.mock.calls[1]![0])
    expect(prompt2).toContain('S1: \\"Alô, é o João?\\"')
    expect(progresso).toHaveBeenCalledWith(expect.any(String), { window: 2, windows: 2 })
    expect(gemini.del).toHaveBeenCalledWith({ name: 'files/abc' })

    for (const kind of ['automatic', 'revised'] as const) {
      const v = (await AudioTranscriptRepository.find(audio.id, kind))!
      expect(v.revision).toBe(1)
      const seg = await AudioTranscriptRepository.segments(v.id)
      expect(seg.map((s) => [s.start_ms, s.speaker_key])).toEqual([[5_000, 'S1'], [330_000, 'S2']])
    }
    const falantes = await AudioSpeaker.findAll({ where: { audio_id: audio.id }, order: [['speaker_key', 'ASC']] })
    expect(falantes.map((f) => f.auto_label)).toEqual(['Falante 1', 'Falante 2'])
    progresso.mockRestore()
  })

  it('só trechos inaudíveis ou nada → sem_fala', async () => {
    provedores = [{ tipo: 'gemini', apiKey: CHAVE_GEMINI }]
    gemini.generate.mockResolvedValueOnce(respostaJanela({ segments: [{ start: '00:00:01', speaker: 'S1', text: '', inaudible: true }] }))
    const audio = await audioNaFila()
    await AudioWorker.drain()
    expect((await AudioEvidence.findByPk(audio.id))!.status).toBe('sem_fala')
  })

  it('Gemini sem cota → OpenAI (≤ 25 MB) sem separar falantes', async () => {
    provedores = [
      { tipo: 'gemini', apiKey: CHAVE_GEMINI },
      { tipo: 'openai', apiKey: CHAVE_OPENAI },
    ]
    gemini.generate.mockRejectedValue(Object.assign(new Error('RESOURCE_EXHAUSTED quota'), { status: 429 }))
    openai.create.mockResolvedValue({ language: 'portuguese', segments: [{ start: 1.2, end: 3, text: ' Bom dia.' }] })
    const audio = await audioNaFila()
    await AudioWorker.drain()
    const a = (await AudioEvidence.findByPk(audio.id))!
    expect(a.status).toBe('pronto_para_revisao')
    expect(a).toMatchObject({ diarization: false, detected_language: 'pt' })
    expect(a.transcribed_by).toMatch(/^openai:/)
  })

  it('acima de 25 MB e só OpenAI → falhou com too_large_for_provider', async () => {
    provedores = [{ tipo: 'openai', apiKey: CHAVE_OPENAI }]
    const audio = await audioNaFila({ size_bytes: 30 * 1024 * 1024 })
    await AudioWorker.drain()
    const a = (await AudioEvidence.findByPk(audio.id))!
    expect(a.status).toBe('falhou')
    expect(a.failure_reason).toBe('too_large_for_provider')
    expect(openai.create).not.toHaveBeenCalled()
  })

  it('nenhum provedor configurado → falhou com not_configured', async () => {
    provedores = []
    const audio = await audioNaFila()
    await AudioWorker.drain()
    const a = (await AudioEvidence.findByPk(audio.id))!
    expect(a.failure_reason).toBe('not_configured')
    expect(a.failure_message).toContain('Config. LLMs')
  })

  it('chave inválida → falhou com key; mensagens e erro do job sem a chave', async () => {
    provedores = [{ tipo: 'gemini', apiKey: CHAVE_GEMINI }]
    gemini.generate.mockRejectedValue(Object.assign(new Error(`API key not valid: ${CHAVE_GEMINI}`), { status: 400 }))
    const audio = await audioNaFila()
    await AudioWorker.drain()
    const a = (await AudioEvidence.findByPk(audio.id))!
    expect(a.failure_reason).toBe('key')
    const job = (await AudioJob.findOne({ where: { audio_id: audio.id } }))!
    for (const texto of [a.failure_message, job.last_error]) {
      expect(texto).not.toContain(CHAVE_GEMINI)
    }
  })

  it('provedor fora do ar → volta à fila (falha transitória), o áudio continua transcrevendo', async () => {
    provedores = [{ tipo: 'gemini', apiKey: CHAVE_GEMINI }]
    gemini.generate.mockRejectedValue(Object.assign(new Error('Service Unavailable'), { status: 503 }))
    const audio = await audioNaFila()
    await AudioWorker.drain()
    const job = (await AudioJob.findOne({ where: { audio_id: audio.id } }))!
    expect(job.status).toBe('queued')
    expect((await AudioEvidence.findByPk(audio.id))!.status).toBe('transcrevendo')
  })

  it('reprocessar substituindo a revisão tira a transcrição antiga do RAG (FR-023)', async () => {
    provedores = [{ tipo: 'gemini', apiKey: CHAVE_GEMINI }]
    gemini.generate.mockResolvedValueOnce(respostaJanela({ segments: [{ start: '00:00:01', speaker: 'S1', text: 'Nova versão', inaudible: false }] }))
    const audio = await audioNaFila()
    const Documents = (await import('../src/models/documents.js')).default
    const doc = await Documents.create({
      user_id: audio.owner_id, original_name: 't.txt', storage_path: 'x', file_type: 'text/plain', file_size: 1, status: 'completo',
      progress: 100, rag_document_id: 'rag-velho', audio_evidence_id: audio.id,
    } as any)
    await audio.update({ rag_document_local_id: doc.getDataValue('id') })
    const { RagClient } = await import('../src/services/rag/RagClient.js')
    const apagar = vi.spyOn(RagClient, 'documentsDelete').mockResolvedValue('deleted')
    await AudioWorker.drain()
    expect(apagar).toHaveBeenCalledWith('rag-velho', expect.anything(), expect.any(String))
    const a = (await AudioEvidence.findByPk(audio.id))!
    expect(a.status).toBe('pronto_para_revisao')
    expect(a.rag_document_local_id).toBeNull()
    apagar.mockRestore()
  })

  it('reprocessar mantendo a revisão (status revisado) só refaz a automática', async () => {
    provedores = [{ tipo: 'gemini', apiKey: CHAVE_GEMINI }]
    gemini.generate.mockResolvedValueOnce(respostaJanela({ segments: [{ start: '00:00:01', speaker: 'S1', text: 'Automática nova', inaudible: false }] }))
    const audio = await criarAudio({ status: 'revisado', duration_ms: 600_000 })
    minioStore.set(audio.storage_key, { buffer: Buffer.alloc(10, 1), contentType: audio.mime_type })
    const { criarTranscricao } = await import('./helpers/audioFixtures.js')
    await criarTranscricao(audio.id, [{ start_ms: 0, text: 'Revisada pelo advogado' }], { revision: 4 })
    await AudioJobRepository.enqueue({ audioId: audio.id, kind: 'transcription' })
    await AudioWorker.drain()
    const a = (await AudioEvidence.findByPk(audio.id))!
    expect(a.status).toBe('revisado')
    const rev = (await AudioTranscriptRepository.find(audio.id, 'revised'))!
    expect(rev.revision).toBe(4)
    expect((await AudioTranscriptRepository.segments(rev.id))[0]!.text).toBe('Revisada pelo advogado')
    const auto = (await AudioTranscriptRepository.find(audio.id, 'automatic'))!
    expect((await AudioTranscriptRepository.segments(auto.id))[0]!.text).toBe('Automática nova')
  })
})
