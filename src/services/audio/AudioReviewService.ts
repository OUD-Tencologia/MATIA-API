import { Op } from 'sequelize'
import sequelize from '../../db.js'
import { AudioInvalidStateError, AudioRevisionConflictError, ValidationError } from '../../errors/errors.js'
import AudioJob from '../../models/AudioJob.js'
import { AudioEventRepository } from '../../repositories/AudioEventRepository.js'
import { AudioJobRepository } from '../../repositories/AudioJobRepository.js'
import { AudioTranscriptRepository, type SegmentData } from '../../repositories/AudioTranscriptRepository.js'
import { MAX_SEGMENTS, MAX_SEGMENT_TEXT, MAX_SPEAKER_NAME } from '../../schemas/audioEvidenceSchema.js'
import type { SaveRevisionDTO, SaveRevisionResultDTO } from '../../dtos/AudioEvidenceDTO.js'
import { Logger } from '../../utils/logger.js'
import { CompanyAccessGuard } from '../CompanyAccessGuard.js'
import { AudioEvidenceService } from './AudioEvidenceService.js'

const log = new Logger()
const CHAVE_FALANTE = /^S\d{1,2}$/

/**
 * Spec 007 — revisão da transcrição (US3, research R14). Grava sempre o conjunto completo da
 * versão revisada; a versão automática nunca é alterada aqui.
 */
export class AudioReviewService {
  static async saveRevision(audioId: string, userId: string, dto: SaveRevisionDTO): Promise<SaveRevisionResultDTO> {
    await CompanyAccessGuard.assertActive(userId)
    const audio = await AudioEvidenceService.findOwnedOrFail(audioId, userId)
    if (audio.status !== 'pronto_para_revisao' && audio.status !== 'revisado') {
      throw new AudioInvalidStateError('A transcrição só pode ser revisada quando estiver pronta para revisão.')
    }

    const existentes = new Set((await AudioTranscriptRepository.speakers(audio.id)).map((s) => s.speaker_key))
    const segmentos = this.validate(dto, audio.duration_ms, existentes)

    const agora = new Date()
    const concluir = dto.complete_review && audio.status === 'pronto_para_revisao'
    const revisado = audio.status === 'revisado' || concluir

    const resultado = await sequelize.transaction(async (transaction) => {
      const revisada = await AudioTranscriptRepository.find(audio.id, 'revised', transaction)
      if (!revisada) throw new AudioInvalidStateError('Este áudio ainda não tem transcrição.')
      if (!(await AudioTranscriptRepository.bumpRevision(revisada.id, dto.base_revision, transaction))) {
        throw new AudioRevisionConflictError(revisada.revision)
      }
      const novos = dto.speakers.map((s) => s.key).filter((k) => CHAVE_FALANTE.test(k))
      await AudioTranscriptRepository.ensureSpeakers(audio.id, novos, transaction)
      await AudioTranscriptRepository.setDisplayNames(
        audio.id,
        dto.speakers.map((s) => ({ key: s.key, display_name: s.display_name?.trim() || null })),
        transaction
      )
      await AudioTranscriptRepository.replaceSegments(revisada.id, segmentos, transaction)

      await audio.update(
        {
          last_reviewed_at: agora,
          reviewed_by: userId,
          ...(concluir ? { status: 'revisado' as const, review_completed_at: agora } : {}),
        },
        { transaction }
      )

      let reindexou = false
      if (revisado) {
        // Um job de reindexação pendente já vai ler a versão mais nova: não precisa de outro
        const pendente = await AudioJob.count({
          where: { audio_id: audio.id, kind: 'reindex', status: { [Op.in]: ['queued'] } },
          transaction,
        })
        if (!pendente) await AudioJobRepository.enqueue({ audioId: audio.id, kind: 'reindex' }, transaction)
        reindexou = true
      }
      await AudioEventRepository.record(
        audio.id,
        userId,
        concluir ? 'review_completed' : 'review_saved',
        { revision: dto.base_revision + 1, segments: segmentos.length },
        transaction
      )
      return { revision: dto.base_revision + 1, reindexou }
    })

    log.info('[AudioReviewService] revisão gravada', { audioId: audio.id, revision: resultado.revision, completed: concluir })
    return { revision: resultado.revision, status: revisado ? 'revisado' : 'pronto_para_revisao', reindex_queued: resultado.reindexou }
  }

  /** Regras de data-model.md (AudioSegment, AudioSpeaker). Devolve os trechos prontos para gravar. */
  static validate(dto: SaveRevisionDTO, durationMs: number, existentes: Set<string>): SegmentData[] {
    const erros: string[] = []
    if (!dto.segments.length) erros.push('A transcrição precisa ter pelo menos um trecho.')
    if (dto.segments.length > MAX_SEGMENTS) erros.push(`A transcrição pode ter no máximo ${MAX_SEGMENTS} trechos.`)

    const declarados = new Set<string>()
    for (const s of dto.speakers) {
      if (!existentes.has(s.key) && !CHAVE_FALANTE.test(s.key)) erros.push(`Falante inválido: ${s.key}.`)
      if (s.display_name && s.display_name.trim().length > MAX_SPEAKER_NAME) {
        erros.push(`O nome do falante pode ter no máximo ${MAX_SPEAKER_NAME} caracteres.`)
      }
      declarados.add(s.key)
    }
    const validos = new Set([...existentes, ...[...declarados].filter((k) => CHAVE_FALANTE.test(k))])

    let anterior = 0
    const segmentos: SegmentData[] = dto.segments.map((s, i) => {
      const n = i + 1
      const texto = s.text.trim()
      if (s.start_ms > durationMs) erros.push(`Trecho ${n}: o tempo passa da duração do áudio.`)
      if (s.start_ms < anterior) erros.push(`Trecho ${n}: o tempo não pode ser anterior ao do trecho de cima.`)
      if (s.end_ms !== null && s.end_ms !== undefined && s.end_ms <= s.start_ms) erros.push(`Trecho ${n}: o fim precisa ser depois do início.`)
      if (!texto && !s.inaudible) erros.push(`Trecho ${n}: o texto está vazio (marque como inaudível se não for possível entender).`)
      if (texto.length > MAX_SEGMENT_TEXT) erros.push(`Trecho ${n}: o texto pode ter no máximo ${MAX_SEGMENT_TEXT} caracteres.`)
      if (!validos.has(s.speaker_key)) erros.push(`Trecho ${n}: falante ${s.speaker_key} não existe.`)
      anterior = Math.max(anterior, s.start_ms)
      return {
        start_ms: s.start_ms,
        end_ms: s.end_ms !== null && s.end_ms !== undefined ? Math.min(s.end_ms, durationMs) : null,
        speaker_key: s.speaker_key,
        text: texto,
        inaudible: s.inaudible,
      }
    })

    if (erros.length) throw new ValidationError(erros.slice(0, 10).join(' '), { errors: erros.slice(0, 50) })
    return segmentos
  }
}
