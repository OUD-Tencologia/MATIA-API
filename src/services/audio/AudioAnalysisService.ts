import sequelize from '../../db.js'
import { AiConfigMissingError, AudioReviewRequiredError, NotFoundError } from '../../errors/errors.js'
import type AudioAnalysis from '../../models/AudioAnalysis.js'
import type { AnalysisFact, AnalysisResult } from '../../models/AudioAnalysis.js'
import type AudioEvidence from '../../models/AudioEvidence.js'
import AudioJob from '../../models/AudioJob.js'
import Documents from '../../models/documents.js'
import type { LlmConfigAttributes } from '../../models/LlmConfig.js'
import { AudioAnalysisRepository } from '../../repositories/AudioAnalysisRepository.js'
import { AudioEventRepository } from '../../repositories/AudioEventRepository.js'
import { AudioEvidenceRepository } from '../../repositories/AudioEvidenceRepository.js'
import { AudioJobRepository } from '../../repositories/AudioJobRepository.js'
import { AudioTranscriptRepository } from '../../repositories/AudioTranscriptRepository.js'
import { LlmConfigRepository } from '../../repositories/LlmConfigRepository.js'
import type { AudioAnalysisDTO, AudioAnalysisSummaryDTO } from '../../dtos/AudioEvidenceDTO.js'
import { formatTimestamp, parseTimestamp } from '../../utils/timestamp.js'
import { Logger } from '../../utils/logger.js'
import { CompanyAccessGuard } from '../CompanyAccessGuard.js'
import { RagClient, type RagCallContext } from '../rag/RagClient.js'
import { RagCallError } from '../rag/ragErrors.js'
import { extractBilling, publicCost } from '../rag/ragMetadata.js'
import { AudioEvidenceService, analysisSummaryDTO } from './AudioEvidenceService.js'
import { TransientJobError, type JobHandler } from './AudioWorker.js'
import { findSegmentAt } from './segmentLookup.js'

const log = new Logger()

/** Aviso fixo (FR-028): acrescentado pelo backend, nunca pela IA. */
export const ANALYSIS_DISCLAIMER =
  'Esta análise foi gerada por inteligência artificial como apoio à decisão. Ela não substitui a avaliação ' +
  'do advogado responsável, que deve conferir os fatos no áudio original e a fundamentação antes de usá-la.'

export const INSUFFICIENT_BASIS_TEXT =
  'A base jurídica consultada não trouxe fundamentação suficiente para este caso. Por isso nenhuma norma ou ' +
  'decisão foi indicada; a fundamentação precisa ser pesquisada pelo advogado.'

/** Ponto de atenção obrigatório (FR-025) quando a IA não o trouxer. */
export const RECORDING_LAWFULNESS_POINT =
  'Verificar a licitude e a admissibilidade da gravação como prova: a gravação feita por um dos interlocutores, ' +
  'mesmo sem o conhecimento do outro, é em regra admitida pelo STF (Tema 237 da repercussão geral), salvo causa ' +
  'legal de sigilo ou de reserva da conversa. Confirmar como a gravação foi obtida e preservada.'

const MAX_ASK_CHARS = 4000

// ─── Textos enviados ao RAG ───────────────────────────────────────────

export function factsQuestion(objective: string | null): string {
  return [
    'O documento é a transcrição revisada de uma gravação de áudio usada como prova. Cada linha começa com a minutagem [hh:mm:ss].',
    objective ? `Objetivo do advogado: ${objective}` : 'Objetivo do advogado: identificar os fatos juridicamente relevantes da gravação.',
    'Responda exatamente neste formato, sem outras seções:',
    'RESUMO:',
    '<resumo objetivo da conversa em até 6 frases>',
    'FATOS:',
    '- [hh:mm:ss] <fato relevante, com a minutagem do trecho da transcrição que o sustenta>',
    'Use somente minutagens que aparecem na transcrição. Não invente fatos nem falas.',
  ].join('\n')
}

export function legalQuestion(objective: string | null, summary: string, facts: AnalysisFact[]): string {
  const cabecalho = [
    'Uma gravação de conversa será usada como prova. Com base no resumo e nos fatos abaixo, responda exatamente com as seções:',
    'FUNDAMENTAÇÃO LEGAL:',
    'PONTOS DE ATENÇÃO:',
    'PRÓXIMOS PASSOS:',
    'Nos pontos de atenção, trate da licitude e da admissibilidade da gravação como prova. Cite apenas normas e decisões ' +
      'que estejam na base consultada. Se a base não trouxer fundamentação suficiente, escreva "BASE INSUFICIENTE" na ' +
      'fundamentação e não cite normas.',
    objective ? `Objetivo do advogado: ${objective}` : '',
    'RESUMO:',
  ]
    .filter(Boolean)
    .join('\n')
  const fatos = facts.map((f) => `- ${f.timestamp_label ? `[${f.timestamp_label}] ` : ''}${f.text}`)
  let texto = `${cabecalho}\n${summary}\nFATOS:\n${fatos.join('\n')}`
  // Limite do /ask: corta os fatos do fim, nunca o cabeçalho
  while (texto.length > MAX_ASK_CHARS && fatos.length > 1) {
    fatos.pop()
    texto = `${cabecalho}\n${summary}\nFATOS:\n${fatos.join('\n')}`
  }
  return texto.slice(0, MAX_ASK_CHARS)
}

// ─── Leitura das respostas ────────────────────────────────────────────

const semMarcacao = (t: string) => t.replace(/\*\*/g, '').replace(/^#+\s*/gm, '')

/** Separa as seções "TÍTULO:" de uma resposta em texto (tolerante a negrito, títulos e acentos). */
export function splitSections(answer: string, titulos: string[]): Record<string, string> {
  const texto = semMarcacao(answer)
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
  const linhas = texto.split(/\r?\n/)
  const saida: Record<string, string[]> = {}
  let atual: string | null = null
  for (const linha of linhas) {
    const n = norm(linha.trim())
    const achado = titulos.find((t) => n.startsWith(`${norm(t)}:`) || n === norm(t))
    if (achado) {
      atual = achado
      saida[atual] = []
      const resto = linha.trim().slice(linha.trim().indexOf(':') + 1).trim()
      if (resto && linha.includes(':')) saida[atual]!.push(resto)
      continue
    }
    if (atual) saida[atual]!.push(linha)
  }
  return Object.fromEntries(Object.entries(saida).map(([k, v]) => [k, v.join('\n').trim()]))
}

/** Itens de lista ("- x", "1. x", "• x"); texto corrido vira um item por parágrafo. */
export function listItems(texto: string | undefined): string[] {
  if (!texto) return []
  const itens = texto
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^([-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean)
  return itens
}

export function parseFacts(answer: string): { summary: string; facts: Array<{ text: string; ms: number | null; label: string | null }> } {
  const s = splitSections(answer, ['RESUMO', 'FATOS'])
  const summary = s['RESUMO'] || (s['FATOS'] === undefined ? semMarcacao(answer).trim() : '')
  const facts = listItems(s['FATOS']).map((item) => {
    const m = /^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*[-–:]?\s*(.*)$/.exec(item)
    const ms = m ? parseTimestamp(m[1]!) : null
    return { text: (m && ms !== null ? m[2]! : item).trim(), ms, label: ms !== null ? formatTimestamp(ms) : null }
  })
  return { summary, facts: facts.filter((f) => f.text) }
}

const BASE_INSUFICIENTE = /base(\s+(normativa|jur[ií]dica|legal))?\s+insuficiente/i

export function parseLegal(answer: string, validationStatus: string | null) {
  const s = splitSections(answer, ['FUNDAMENTAÇÃO LEGAL', 'PONTOS DE ATENÇÃO', 'PRÓXIMOS PASSOS'])
  const fundamentacao = s['FUNDAMENTAÇÃO LEGAL'] ?? ''
  const insuficiente =
    BASE_INSUFICIENTE.test(fundamentacao) ||
    (!fundamentacao && BASE_INSUFICIENTE.test(answer)) ||
    /insufficient/i.test(validationStatus ?? '')
  const pontos = listItems(s['PONTOS DE ATENÇÃO'])
  const temLicitude = pontos.some((p) => /licit|admissib|grava[çc][ãa]o/i.test(p))
  return {
    legal_basis: insuficiente ? INSUFFICIENT_BASIS_TEXT : fundamentacao || null,
    legal_basis_insufficient: insuficiente || !fundamentacao,
    attention_points: temLicitude ? pontos : [...pontos, RECORDING_LAWFULNESS_POINT],
    next_steps: listItems(s['PRÓXIMOS PASSOS']),
  }
}

// ─── Serviço ──────────────────────────────────────────────────────────

/**
 * Spec 007 — análise jurídica do áudio (US5, research R7). Só a pedido (FR-024); a IA analisa e o
 * advogado decide (FR-028). Roda como job `analysis`.
 */
export class AudioAnalysisService {
  static async request(audioId: string, userId: string, objective: string | null | undefined): Promise<AudioAnalysisSummaryDTO> {
    await CompanyAccessGuard.assertActive(userId)
    const audio = await AudioEvidenceService.findOwnedOrFail(audioId, userId)
    if (audio.status !== 'revisado') throw new AudioReviewRequiredError('Conclua a revisão da transcrição antes de pedir uma análise.')
    const revisada = await AudioTranscriptRepository.find(audio.id, 'revised')
    if (!revisada) throw new AudioReviewRequiredError()

    const objetivo = objective?.trim() ? objective.trim().slice(0, 1000) : null
    const analise = await sequelize.transaction(async (transaction) => {
      const a = await AudioAnalysisRepository.create(
        { audio_id: audio.id, objective: objetivo, based_on_revision: revisada.revision, status: 'gerando' },
        transaction
      )
      await AudioJobRepository.enqueue({ audioId: audio.id, kind: 'analysis', analysisId: a.id }, transaction)
      await AudioEventRepository.record(audio.id, userId, 'analysis_requested', { analysis_id: a.id, revision: revisada.revision }, transaction)
      return a
    })
    return analysisSummaryDTO(analise)
  }

  static async list(audioId: string, userId: string): Promise<AudioAnalysisSummaryDTO[]> {
    const audio = await AudioEvidenceService.findOwnedOrFail(audioId, userId)
    return (await AudioAnalysisRepository.listByAudio(audio.id)).map(analysisSummaryDTO)
  }

  static async get(audioId: string, analysisId: string, userId: string): Promise<AudioAnalysisDTO> {
    const audio = await AudioEvidenceService.findOwnedOrFail(audioId, userId)
    const a = await AudioAnalysisRepository.findInAudio(analysisId, audio.id)
    if (!a) throw new NotFoundError('Análise', analysisId)
    return { ...analysisSummaryDTO(a), result: a.result, failure_message: a.failure_message, usage: a.usage, cost: a.cost }
  }

  static async remove(audioId: string, analysisId: string, userId: string): Promise<void> {
    const audio = await AudioEvidenceService.findOwnedOrFail(audioId, userId)
    const a = await AudioAnalysisRepository.findInAudio(analysisId, audio.id)
    if (!a) throw new NotFoundError('Análise', analysisId)
    await sequelize.transaction(async (transaction) => {
      await AudioJob.update(
        { status: 'cancelled', locked_until: null },
        { where: { analysis_id: a.id, status: ['queued', 'running'] }, transaction }
      )
      await AudioJob.destroy({ where: { analysis_id: a.id, status: ['cancelled', 'done', 'failed'] }, transaction })
      await AudioAnalysisRepository.destroy(a.id, transaction)
    })
  }

  /** Monta a análise a partir das duas respostas do RAG, conferindo cada minutagem nos trechos revisados. */
  static async run(audio: AudioEvidence, analysis: AudioAnalysis): Promise<void> {
    const config = (await LlmConfigRepository.findPadrao()) as unknown as LlmConfigAttributes | null
    if (!config) throw new AiConfigMissingError()

    const docLocal = audio.rag_document_local_id ? await Documents.findByPk(audio.rag_document_local_id) : null
    const ragDocumentId = docLocal?.getDataValue('rag_document_id') as string | undefined
    // Transcrição revisada ainda sendo indexada (job reindex pendente): tenta de novo depois
    if (!ragDocumentId) throw new TransientJobError('A transcrição ainda está sendo preparada para a IA.')

    const revisada = await AudioTranscriptRepository.find(audio.id, 'revised')
    const trechos = revisada ? await AudioTranscriptRepository.segments(revisada.id) : []
    const ctx: RagCallContext = { userId: audio.owner_id, companyId: audio.company_id }

    const r1 = await chamarRag(() =>
      RagClient.documentsAsk(
        {
          question: factsQuestion(analysis.objective),
          document_ids: [ragDocumentId],
          include_sources: false,
          top_k: 12,
          ia: config.ia,
          ia_model: config.ia_model,
          response_style: 'detalhada',
        },
        ctx,
        config.api_key ?? null
      )
    )
    const lidos = parseFacts(String(r1['answer'] ?? ''))
    const facts: AnalysisFact[] = lidos.facts.map((f) => ({
      text: f.text,
      timestamp_ms: f.ms,
      timestamp_label: f.label,
      confirmed: f.ms !== null && !!findSegmentAt(trechos, f.ms, audio.duration_ms),
    }))

    const r2 = await chamarRag(() =>
      RagClient.ask(
        {
          question: legalQuestion(analysis.objective, lidos.summary, facts),
          ia: config.ia,
          ia_model: config.ia_model,
          chat_history: [],
          include_sources: true,
          response_style: 'detalhada',
        },
        ctx,
        config.api_key ?? null
      )
    )
    const juridico = parseLegal(String(r2['answer'] ?? ''), typeof r2['validation_status'] === 'string' ? (r2['validation_status'] as string) : null)

    const result: AnalysisResult = { summary: lidos.summary, facts, ...juridico, disclaimer: ANALYSIS_DISCLAIMER }
    const b1 = extractBilling(r1)
    const b2 = extractBilling(r2)
    const soma = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0))
    await AudioAnalysisRepository.update(analysis.id, {
      status: 'pronta',
      result,
      failure_message: null,
      usage: { facts: b1.usage, legal_basis: b2.usage },
      cost: {
        total: { usd: soma(b1.costUsd, b2.costUsd), brl: soma(b1.costBrl, b2.costBrl) },
        facts: publicCost(b1),
        legal_basis: publicCost(b2),
      },
      completed_at: new Date(),
    })
    log.info('[AudioAnalysisService] análise pronta', {
      audioId: audio.id,
      analysisId: analysis.id,
      facts: facts.length,
      unconfirmed: facts.filter((f) => !f.confirmed).length,
      insufficient: juridico.legal_basis_insufficient,
    })
  }
}

/** Erro do RAG: os transitórios voltam à fila do worker; os demais são definitivos. */
async function chamarRag<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof RagCallError && (err.operationStatus === 'retryable' || err.operationStatus === 'uncertain')) {
      throw new TransientJobError(err.message, err)
    }
    throw err
  }
}

/** Handler do job `analysis`. */
export const AudioAnalysisJob: JobHandler = {
  async run(job) {
    if (!job.analysis_id) return
    const [audio, analise] = await Promise.all([AudioEvidenceRepository.findById(job.audio_id), AudioAnalysisRepository.findById(job.analysis_id)])
    if (!audio || !analise) return // excluídos enquanto esperavam
    await AudioAnalysisService.run(audio, analise)
  },
  async onFinalFailure(job, error) {
    if (!job.analysis_id) return
    const mensagem =
      error instanceof AiConfigMissingError
        ? error.message
        : error instanceof RagCallError
          ? error.message
          : 'Não foi possível gerar a análise agora. Tente pedir de novo em alguns minutos.'
    await AudioAnalysisRepository.update(job.analysis_id, { status: 'falhou', failure_message: mensagem, completed_at: new Date() }).catch(() => undefined)
  },
}
