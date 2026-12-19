import { randomUUID } from 'node:crypto'
import sequelize from '../../db.js'
import { audioTermsVersion } from '../../config/audio.js'
import {
  AudioConfirmReplaceRevisedError,
  AudioDuplicateError,
  AudioInvalidStateError,
  AudioNotTranscribedError,
  AudioTermsRequiredError,
  AudioTermsVersionMismatchError,
  NotFoundError,
} from '../../errors/errors.js'
import AudioEvidence, { AUDIO_STATUS_LABELS } from '../../models/AudioEvidence.js'
import type AudioAnalysis from '../../models/AudioAnalysis.js'
import AudioTermsAcceptance from '../../models/AudioTermsAcceptance.js'
import type { TranscriptKind } from '../../models/AudioTranscript.js'
import Conversation from '../../models/conversation.js'
import Documents from '../../models/documents.js'
import Profile from '../../models/profile.js'
import { AudioAnalysisRepository } from '../../repositories/AudioAnalysisRepository.js'
import { AudioEventRepository } from '../../repositories/AudioEventRepository.js'
import { AudioEvidenceRepository, type AudioListFilters } from '../../repositories/AudioEvidenceRepository.js'
import { AudioJobRepository } from '../../repositories/AudioJobRepository.js'
import { AudioTranscriptRepository } from '../../repositories/AudioTranscriptRepository.js'
import { ConversationRepository } from '../../repositories/ConversationRepository.js'
import { CompanyAccessGuard } from '../CompanyAccessGuard.js'
import { MinioService } from '../Minioservice.js'
import { RagClient } from '../rag/RagClient.js'
import { formatTimestamp } from '../../utils/timestamp.js'
import { Logger } from '../../utils/logger.js'
import type {
  AudioAnalysisSummaryDTO,
  AudioEvidenceDTO,
  AudioEvidenceListItemDTO,
  AudioSpeakerDTO,
  AudioTermsDTO,
  AudioTranscriptDTO,
} from '../../dtos/AudioEvidenceDTO.js'
import { AudioUploadPipeline, type IncomingAudioFile } from './AudioUploadPipeline.js'
import type { CitationAudio } from './AudioCitationVerifier.js'

const log = new Logger()

export type DuplicateAction = 'ask' | 'keep_copy'

/**
 * Spec 007 — áudio como prova: termo, envio, leitura, nova tentativa, download e exclusão.
 * Todo acesso é do dono (Princípio III): áudio de outro usuário responde 404 — inclusive para
 * ADMIN e SUPER-ADMIN (clarificação 1).
 */
export class AudioEvidenceService {
  // ─── Termo de uso (FR-001a) ──────────────────────────────────────────

  static async getTerms(userId: string): Promise<AudioTermsDTO> {
    const versao = audioTermsVersion()
    const aceite = await AudioTermsAcceptance.findOne({ where: { user_id: userId, term_version: versao } })
    return { current_version: versao, accepted: !!aceite, accepted_at: aceite ? aceite.accepted_at.toISOString() : null }
  }

  static async acceptTerms(userId: string, version: string, ip: string | null): Promise<{ accepted_at: string }> {
    const versao = audioTermsVersion()
    if (version !== versao) throw new AudioTermsVersionMismatchError(versao)
    const [aceite] = await AudioTermsAcceptance.findOrCreate({
      where: { user_id: userId, term_version: versao },
      defaults: { user_id: userId, term_version: versao, ip: ip?.slice(0, 64) ?? null },
    })
    return { accepted_at: aceite.accepted_at.toISOString() }
  }

  static async assertTermsAccepted(userId: string): Promise<void> {
    const versao = audioTermsVersion()
    const aceite = await AudioTermsAcceptance.count({ where: { user_id: userId, term_version: versao } })
    if (!aceite) throw new AudioTermsRequiredError(versao)
  }

  // ─── Envio (US1, FR-001 a FR-006) ────────────────────────────────────

  /**
   * Ordem: empresa ativa → termo → posse da conversa → pipeline (tipo, tamanho, hash, duração) →
   * duplicata → registro + job de transcrição + evento, numa transação.
   */
  static async upload(
    file: IncomingAudioFile,
    userId: string,
    conversaInformada: string | null,
    duplicateAction: DuplicateAction
  ): Promise<AudioEvidenceDTO> {
    const { companyId } = await CompanyAccessGuard.assertActive(userId)
    await this.assertTermsAccepted(userId)
    if (conversaInformada && !(await ConversationRepository.findOwned(conversaInformada, userId))) {
      throw new NotFoundError('Conversa', conversaInformada)
    }

    const audioId = randomUUID()
    const guardado = await AudioUploadPipeline.store(file, userId, audioId)

    const descartar = () => MinioService.deleteObject(guardado.storageKey).catch(() => undefined)
    let identico: AudioEvidence | null = null
    let conversationId: string
    try {
      const { sameConversation, otherConversation } = conversaInformada
        ? await AudioEvidenceRepository.findByHash(userId, guardado.sha256, conversaInformada)
        : { sameConversation: null, otherConversation: await AudioEvidenceRepository.findAnyByHash(userId, guardado.sha256) }
      if (sameConversation && duplicateAction !== 'keep_copy') {
        await descartar()
        throw new AudioDuplicateError(sameConversation.id, sameConversation.original_name)
      }
      identico = sameConversation ?? otherConversation

      conversationId = await sequelize.transaction(async (transaction) => {
        // Sem conversa (chat novo): cria uma, como o envio de documentos
        const conversa =
          conversaInformada ??
          ((
            await Conversation.create(
              {
                user_id: userId,
                company_id: companyId,
                title: `Áudio: ${nomeSeguro(file.filename, guardado.extension).slice(0, 40)}`,
                is_favorite: false,
                last_message_at: new Date(),
              } as any,
              { transaction }
            )
          ).get('id') as string)
        await AudioEvidenceRepository.create(
          {
            id: audioId,
            owner_id: userId,
            company_id: companyId,
            conversation_id: conversa,
            original_name: nomeSeguro(file.filename, guardado.extension),
            mime_type: guardado.mimeType,
            size_bytes: guardado.sizeBytes,
            duration_ms: guardado.durationMs,
            sha256: guardado.sha256,
            storage_key: guardado.storageKey,
            status: 'na_fila',
          },
          transaction
        )
        await AudioJobRepository.enqueue({ audioId, kind: 'transcription' }, transaction)
        await AudioEventRepository.record(audioId, userId, 'uploaded', { sha256: guardado.sha256, size_bytes: guardado.sizeBytes }, transaction)
        return conversa
      })
    } catch (err) {
      if (!(err instanceof AudioDuplicateError)) await descartar()
      throw err
    }

    log.info('[AudioEvidenceService] áudio recebido', { audioId, userId, size: guardado.sizeBytes, durationMs: guardado.durationMs })
    const dto = await this.get(audioId, userId)
    if (identico) dto.identical_to = { audio_id: identico.id, original_name: identico.original_name, conversation_id: identico.conversation_id }
    return dto
  }

  // ─── Leitura ─────────────────────────────────────────────────────────

  /** Áudio do dono ou 404 (sem revelar se existe para outro usuário). */
  static async findOwnedOrFail(audioId: string, userId: string): Promise<AudioEvidence> {
    const audio = await AudioEvidenceRepository.findOwned(audioId, userId)
    if (!audio) throw new NotFoundError('Áudio', audioId)
    return audio
  }

  static async list(userId: string, filtros: AudioListFilters) {
    const { rows, count } = await AudioEvidenceRepository.listOwned(userId, filtros)
    const items = await this.toListItems(rows)
    return { items, total: count, page: filtros.page, per_page: filtros.perPage }
  }

  /** Lista resumida dos áudios de uma conversa do dono (chips do chat no histórico). */
  static async listForConversation(conversationId: string, userId: string): Promise<AudioEvidenceListItemDTO[]> {
    return this.toListItems(await AudioEvidenceRepository.listByConversation(conversationId, userId))
  }

  static async get(audioId: string, userId: string): Promise<AudioEvidenceDTO> {
    const audio = await this.findOwnedOrFail(audioId, userId)
    const [falantes, revisada, job, analises, nomes] = await Promise.all([
      AudioTranscriptRepository.speakers(audio.id),
      AudioTranscriptRepository.find(audio.id, 'revised'),
      AudioJobRepository.activeTranscription(audio.id),
      AudioAnalysisRepository.listByAudio(audio.id),
      nomesDosUsuarios([audio.owner_id, audio.reviewed_by]),
    ])
    return {
      id: audio.id,
      original_name: audio.original_name,
      mime_type: audio.mime_type,
      size_bytes: audio.size_bytes,
      duration_ms: audio.duration_ms,
      sha256: audio.sha256,
      status: audio.status,
      status_label: AUDIO_STATUS_LABELS[audio.status],
      failure_reason: audio.failure_reason,
      failure_message: audio.failure_message,
      detected_language: audio.detected_language,
      diarization: audio.diarization,
      transcribed_by: audio.transcribed_by,
      conversation_id: audio.conversation_id,
      created_at: audio.created_at.toISOString(),
      uploaded_by: { id: audio.owner_id, name: nomes.get(audio.owner_id) ?? null },
      review_completed_at: audio.review_completed_at?.toISOString() ?? null,
      last_reviewed_at: audio.last_reviewed_at?.toISOString() ?? null,
      reviewed_by: audio.reviewed_by ? { id: audio.reviewed_by, name: nomes.get(audio.reviewed_by) ?? null } : null,
      speakers: falantes.map(speakerDTO),
      revised_revision: revisada?.revision ?? null,
      progress: job?.progress ?? null,
      analyses: analises.map(analysisSummaryDTO),
    }
  }

  /** Transcrição (revisada por padrão; se ainda não existir, a automática). 409 sem transcrição. */
  static async getTranscript(audioId: string, userId: string, version: TranscriptKind = 'revised'): Promise<AudioTranscriptDTO> {
    const audio = await this.findOwnedOrFail(audioId, userId)
    let versao = await AudioTranscriptRepository.find(audio.id, version)
    if (!versao && version === 'revised') versao = await AudioTranscriptRepository.find(audio.id, 'automatic')
    if (!versao) throw new AudioNotTranscribedError()
    const [trechos, falantes] = await Promise.all([
      AudioTranscriptRepository.segments(versao.id),
      AudioTranscriptRepository.speakers(audio.id),
    ])
    return {
      version: versao.kind,
      revision: versao.revision,
      speakers: falantes.map(speakerDTO),
      segments: trechos.map((t) => ({
        position: t.position,
        start_ms: t.start_ms,
        end_ms: t.end_ms,
        label: formatTimestamp(t.start_ms),
        speaker_key: t.speaker_key,
        text: t.text,
        inaudible: t.inaudible,
      })),
    }
  }

  /**
   * Spec 007 (US6): áudios revisados e já consultáveis pela IA numa conversa do dono, com os trechos
   * revisados — base do verificador de citações. Vazio quando não há áudio (o chat segue igual).
   */
  static async citationAudiosForConversation(conversationId: string, userId: string): Promise<CitationAudio[]> {
    const audios = await AudioEvidence.findAll({
      where: { conversation_id: conversationId, owner_id: userId, status: 'revisado' },
    })
    const saida: CitationAudio[] = []
    for (const a of audios.filter((x) => x.rag_document_local_id)) {
      const revisada = await AudioTranscriptRepository.find(a.id, 'revised')
      if (!revisada) continue
      const segmentos = await AudioTranscriptRepository.segments(revisada.id)
      saida.push({ audioId: a.id, originalName: a.original_name, durationMs: a.duration_ms, segments: segmentos })
    }
    return saida
  }

  // ─── Nova tentativa / reprocessamento (FR-013, FR-019) ────────────────

  static async retry(audioId: string, userId: string, replaceRevised: boolean | undefined): Promise<AudioEvidenceDTO> {
    await CompanyAccessGuard.assertActive(userId)
    const audio = await this.findOwnedOrFail(audioId, userId)
    if (audio.status === 'na_fila' || audio.status === 'transcrevendo') {
      throw new AudioInvalidStateError('A transcrição deste áudio já está em andamento.')
    }
    if (audio.status === 'revisado' && replaceRevised === undefined) throw new AudioConfirmReplaceRevisedError()

    await sequelize.transaction(async (transaction) => {
      await AudioJobRepository.enqueue({ audioId: audio.id, kind: 'transcription' }, transaction)
      // Revisado sem substituir: a revisão fica; o job só refaz a versão automática (status continua revisado)
      const manterRevisao = audio.status === 'revisado' && replaceRevised === false
      await audio.update(
        manterRevisao
          ? { failure_reason: null, failure_message: null }
          : { status: 'na_fila', failure_reason: null, failure_message: null },
        { transaction }
      )
      await AudioEventRepository.record(audio.id, userId, 'transcription_retried', { replace_revised: replaceRevised ?? null }, transaction)
    })
    return this.get(audio.id, userId)
  }

  // ─── Original (US2, FR-005) ──────────────────────────────────────────

  static async getOriginalUrl(audioId: string, userId: string): Promise<{ url: string; expires_at: string; sha256: string }> {
    const audio = await this.findOwnedOrFail(audioId, userId)
    const { url, expires_at } = await MinioService.getPresignedUrl(audio.storage_key, 900, audio.original_name)
    await AudioEventRepository.record(audio.id, userId, 'original_downloaded')
    return { url, expires_at, sha256: audio.sha256 }
  }

  // ─── Exclusão (FR-035, FR-036; research R12) ──────────────────────────

  static async remove(audioId: string, userId: string): Promise<void> {
    const audio = await this.findOwnedOrFail(audioId, userId)
    await this.destroy(audio, userId)
  }

  /** Exclusão da conversa: remove os áudios dela (o dono da conversa já foi validado por quem chama). */
  static async removeAllForConversation(conversationId: string, actingUserId: string): Promise<void> {
    for (const audio of await AudioEvidenceRepository.listAllByConversation(conversationId)) {
      await this.destroy(audio, actingUserId)
    }
  }

  /** Exclusão do usuário: remove os áudios dele, inclusive as transcrições indexadas no RAG. */
  static async removeAllForOwner(ownerId: string): Promise<void> {
    for (const audio of await AudioEvidence.findAll({ where: { owner_id: ownerId } })) {
      await this.destroy(audio, ownerId)
    }
  }

  private static async destroy(audio: AudioEvidence, actingUserId: string): Promise<void> {
    await AudioJobRepository.cancelForAudio(audio.id)

    // Transcrições indexadas no RAG (falha aqui não impede a exclusão local; o id fica no log)
    const docs = await Documents.findAll({ where: { audio_evidence_id: audio.id } as any })
    for (const d of docs) {
      const ragId = d.getDataValue('rag_document_id')
      if (!ragId) continue
      try {
        const r = await RagClient.documentsDelete(ragId, { userId: audio.owner_id, companyId: audio.company_id }, 'Áudio de prova excluído pelo usuário')
        if (r === 'skipped') log.warn('[AudioEvidenceService] transcrição não removida do RAG (sem chave administrativa)', { audioId: audio.id, ragDocumentId: ragId })
      } catch (err) {
        log.error('[AudioEvidenceService] falha ao remover a transcrição do RAG', err as Error, { audioId: audio.id, ragDocumentId: ragId })
      }
    }

    await MinioService.deletePrefix(`users/${audio.owner_id}/audios/${audio.id}/`)
    await sequelize.transaction(async (transaction) => {
      await AudioEvidenceRepository.destroyWithChildren(audio.id, transaction)
      await AudioEventRepository.record(audio.id, actingUserId, 'deleted', { sha256: audio.sha256 }, transaction)
    })
    log.info('[AudioEvidenceService] áudio excluído', { audioId: audio.id, userId: actingUserId })
  }

  // ─── DTOs ─────────────────────────────────────────────────────────────

  private static async toListItems(rows: AudioEvidence[]): Promise<AudioEvidenceListItemDTO[]> {
    const ids = rows.map((r) => r.id)
    const [progresso, pendentes] = await Promise.all([
      AudioJobRepository.activeTranscriptionsProgress(ids),
      AudioEvidenceRepository.pendingAnalysesCount(ids),
    ])
    return rows.map((a) => ({
      id: a.id,
      original_name: a.original_name,
      duration_ms: a.duration_ms,
      size_bytes: a.size_bytes,
      status: a.status,
      status_label: AUDIO_STATUS_LABELS[a.status],
      conversation_id: a.conversation_id,
      conversation_title: ((a as any).conversation?.get?.('title') as string | undefined) ?? null,
      created_at: a.created_at.toISOString(),
      progress: progresso.get(a.id) ?? null,
      failure_message: a.failure_message,
      pending_analyses: pendentes.get(a.id) ?? 0,
    }))
  }
}

export function speakerDTO(s: { speaker_key: string; auto_label: string; display_name: string | null }): AudioSpeakerDTO {
  return { key: s.speaker_key, auto_label: s.auto_label, display_name: s.display_name }
}

export function analysisSummaryDTO(a: AudioAnalysis): AudioAnalysisSummaryDTO {
  return {
    id: a.id,
    objective: a.objective,
    status: a.status,
    created_at: a.created_at.toISOString(),
    completed_at: a.completed_at?.toISOString() ?? null,
    based_on_revision: a.based_on_revision,
  }
}

async function nomesDosUsuarios(ids: Array<string | null>): Promise<Map<string, string>> {
  const unicos = [...new Set(ids.filter((i): i is string => !!i))]
  const perfis = unicos.length ? await Profile.findAll({ where: { id: unicos }, attributes: ['id', 'nome'] }) : []
  return new Map(perfis.map((p) => [p.get('id') as string, p.get('nome') as string]))
}

/** Nome exibido: o enviado, sem caminho e com no máximo 200 caracteres (nunca usado no caminho do objeto). */
function nomeSeguro(nome: string | undefined, extensao: string): string {
  // Sem caminho e sem caracteres de controle (código < 32)
  const semControle = [...(nome ?? '')].filter((c) => c.charCodeAt(0) >= 32).join('')
  const base = semControle.split(/[\\/]/).pop()?.trim() ?? ''
  return (base || `audio.${extensao}`).slice(0, 200)
}
