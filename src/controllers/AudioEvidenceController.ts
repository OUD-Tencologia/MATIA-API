import type { FastifyReply, FastifyRequest } from 'fastify'
import { audioMaxBytes } from '../config/audio.js'
import { ValidationError } from '../errors/errors.js'
import type { AudioStatus } from '../models/AudioEvidence.js'
import type { TranscriptKind } from '../models/AudioTranscript.js'
import { AudioEvidenceService, type DuplicateAction } from '../services/audio/AudioEvidenceService.js'
import { AudioReviewService } from '../services/audio/AudioReviewService.js'
import type { DegravacaoInputDTO, SaveRevisionDTO } from '../dtos/AudioEvidenceDTO.js'
import { DegravacaoService } from '../services/audio/DegravacaoService.js'
import { AudioAnalysisService } from '../services/audio/AudioAnalysisService.js'
import { paginatedResponse, successResponse } from '../utils/response.js'

interface JwtUser {
  id: string
}

type IdParams = { Params: { id: string } }

/** Spec 007 — traduz HTTP ↔ serviços de áudio; o dono vem sempre do token (Princípio III). */
export class AudioEvidenceController {
  static async terms(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    return reply.send(successResponse(await AudioEvidenceService.getTerms(id)))
  }

  static async acceptTerms(request: FastifyRequest<{ Body: { version: string } }>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    const data = await AudioEvidenceService.acceptTerms(id, request.body.version, request.ip ?? null)
    return reply.send(successResponse(data, 'Termo aceito'))
  }

  static async upload(
    request: FastifyRequest<{ Querystring: { conversation_id?: string; duplicate_action?: DuplicateAction } }>,
    reply: FastifyReply
  ) {
    const { id } = request.user as JwtUser
    if (!request.isMultipart()) throw new ValidationError('Envie o áudio como multipart/form-data, no campo "file".')
    const data = await request.file({ limits: { fileSize: audioMaxBytes() } })
    if (!data) throw new ValidationError('Nenhum arquivo enviado.')
    // duplicate_action pode vir na querystring ou como campo antes do arquivo
    const campo = (data.fields['duplicate_action'] as { value?: unknown } | undefined)?.value
    const acao = (request.query.duplicate_action ?? campo) === 'keep_copy' ? 'keep_copy' : 'ask'
    const audio = await AudioEvidenceService.upload(
      { stream: data.file, filename: data.filename, declaredMime: data.mimetype },
      id,
      request.query.conversation_id ?? null,
      acao
    )
    return reply.status(201).send(successResponse(audio, 'Áudio recebido. A transcrição foi iniciada.'))
  }

  static async list(
    request: FastifyRequest<{
      Querystring: { page?: number; per_page?: number; status?: AudioStatus | 'pending'; conversation_id?: string; q?: string }
    }>,
    reply: FastifyReply
  ) {
    const { id } = request.user as JwtUser
    const q = request.query
    const r = await AudioEvidenceService.list(id, {
      page: q.page ?? 1,
      perPage: q.per_page ?? 20,
      status: q.status,
      conversationId: q.conversation_id,
      q: q.q?.trim() || undefined,
    })
    return reply.send(paginatedResponse(r.items, r.page, r.per_page, r.total))
  }

  static async get(request: FastifyRequest<IdParams>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    return reply.send(successResponse(await AudioEvidenceService.get(request.params.id, id)))
  }

  static async transcript(request: FastifyRequest<IdParams & { Querystring: { version?: TranscriptKind } }>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    const data = await AudioEvidenceService.getTranscript(request.params.id, id, request.query.version ?? 'revised')
    return reply.send(successResponse(data))
  }

  static async originalUrl(request: FastifyRequest<IdParams>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    return reply.send(successResponse(await AudioEvidenceService.getOriginalUrl(request.params.id, id)))
  }

  static async saveTranscript(request: FastifyRequest<IdParams & { Body: SaveRevisionDTO }>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    const data = await AudioReviewService.saveRevision(request.params.id, id, request.body)
    return reply.send(successResponse(data, data.status === 'revisado' ? 'Revisão gravada' : 'Rascunho da revisão gravado'))
  }

  static async retry(request: FastifyRequest<IdParams & { Body: { replace_revised?: boolean } | null }>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    const data = await AudioEvidenceService.retry(request.params.id, id, request.body?.replace_revised)
    return reply.status(202).send(successResponse(data, 'Transcrição colocada na fila'))
  }

  static async requestAnalysis(request: FastifyRequest<IdParams & { Body: { objective?: string | null } | null }>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    const data = await AudioAnalysisService.request(request.params.id, id, request.body?.objective)
    return reply.status(202).send(successResponse(data, 'Análise iniciada'))
  }

  static async listAnalyses(request: FastifyRequest<IdParams>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    return reply.send(successResponse(await AudioAnalysisService.list(request.params.id, id)))
  }

  static async getAnalysis(request: FastifyRequest<{ Params: { id: string; analysisId: string } }>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    return reply.send(successResponse(await AudioAnalysisService.get(request.params.id, request.params.analysisId, id)))
  }

  static async removeAnalysis(request: FastifyRequest<{ Params: { id: string; analysisId: string } }>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    await AudioAnalysisService.remove(request.params.id, request.params.analysisId, id)
    return reply.status(204).send()
  }

  static async degravacao(request: FastifyRequest<IdParams & { Body: DegravacaoInputDTO | null }>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    const data = await DegravacaoService.export(request.params.id, id, request.body ?? null)
    return reply.status(201).send(successResponse(data, 'Degravação gerada'))
  }

  static async remove(request: FastifyRequest<IdParams>, reply: FastifyReply) {
    const { id } = request.user as JwtUser
    await AudioEvidenceService.remove(request.params.id, id)
    return reply.status(204).send()
  }
}
