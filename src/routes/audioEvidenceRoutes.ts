import type { FastifyInstance } from 'fastify'
import { AudioEvidenceController } from '../controllers/AudioEvidenceController.js'
import {
  acceptTermsSchema,
  analysisSchema,
  deleteAnalysisSchema,
  degravacaoSchema,
  deleteAudioSchema,
  getAudioSchema,
  getTranscriptSchema,
  listAnalysesSchema,
  listAudioSchema,
  originalUrlSchema,
  requestAnalysisSchema,
  retrySchema,
  saveTranscriptSchema,
  termsSchema,
  uploadAudioSchema,
} from '../schemas/audioEvidenceSchema.js'
import { userRateLimitKey } from './generatedDocumentRoutes.js'

/**
 * Spec 007 — áudio como prova (/api/audio-evidence). Todas as rotas exigem token; o acesso é
 * sempre do dono do áudio (outro usuário recebe 404, inclusive ADMIN e SUPER-ADMIN).
 */
const audioEvidenceRoutes = async (fastify: FastifyInstance) => {
  const auth = { preHandler: [fastify.authenticate] }
  // contracts/api.md: envio 20/h por usuário; análise 30/h; demais rotas, o limite global
  const porHora = (max: number) => ({ rateLimit: { max, timeWindow: '1 hour', keyGenerator: userRateLimitKey(fastify) } })

  fastify.get('/terms', { schema: termsSchema, ...auth }, AudioEvidenceController.terms as any)
  fastify.post('/terms/accept', { schema: acceptTermsSchema, ...auth }, AudioEvidenceController.acceptTerms as any)

  fastify.post('/', { schema: uploadAudioSchema, ...auth, config: porHora(20) }, AudioEvidenceController.upload as any)
  fastify.get('/', { schema: listAudioSchema, ...auth }, AudioEvidenceController.list as any)
  fastify.get('/:id', { schema: getAudioSchema, ...auth }, AudioEvidenceController.get as any)
  fastify.get('/:id/transcript', { schema: getTranscriptSchema, ...auth }, AudioEvidenceController.transcript as any)
  fastify.get('/:id/original-url', { schema: originalUrlSchema, ...auth }, AudioEvidenceController.originalUrl as any)
  fastify.put('/:id/transcript', { schema: saveTranscriptSchema, ...auth }, AudioEvidenceController.saveTranscript as any)
  fastify.post('/:id/retry', { schema: retrySchema, ...auth }, AudioEvidenceController.retry as any)
  fastify.post('/:id/analyses', { schema: requestAnalysisSchema, ...auth, config: porHora(30) }, AudioEvidenceController.requestAnalysis as any)
  fastify.get('/:id/analyses', { schema: listAnalysesSchema, ...auth }, AudioEvidenceController.listAnalyses as any)
  fastify.get('/:id/analyses/:analysisId', { schema: analysisSchema, ...auth }, AudioEvidenceController.getAnalysis as any)
  fastify.delete('/:id/analyses/:analysisId', { schema: deleteAnalysisSchema, ...auth }, AudioEvidenceController.removeAnalysis as any)
  fastify.post('/:id/degravacao', { schema: degravacaoSchema, ...auth }, AudioEvidenceController.degravacao as any)
  fastify.delete('/:id', { schema: deleteAudioSchema, ...auth }, AudioEvidenceController.remove as any)
}

export default audioEvidenceRoutes
