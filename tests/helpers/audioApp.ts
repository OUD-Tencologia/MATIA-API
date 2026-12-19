/** Spec 007 — app de teste das rotas /api/audio-evidence (use com vi.mock do Minioservice no arquivo de teste). */
import type { FastifyInstance } from 'fastify'
import { buildTestApp } from './authTokens.js'
import { multipart } from './multipartBody.js'
import audioEvidenceRoutes from '../../src/routes/audioEvidenceRoutes.js'
import AudioTermsAcceptance from '../../src/models/AudioTermsAcceptance.js'
import Conversation from '../../src/models/conversation.js'
import { audioTermsVersion } from '../../src/config/audio.js'

export const BASE = '/api/audio-evidence'

export function buildAudioApp(): Promise<FastifyInstance> {
  return buildTestApp(audioEvidenceRoutes, BASE)
}

export async function aceitarTermo(userId: string): Promise<void> {
  await AudioTermsAcceptance.findOrCreate({
    where: { user_id: userId, term_version: audioTermsVersion() },
    defaults: { user_id: userId, term_version: audioTermsVersion(), ip: null },
  })
}

export async function novaConversa(userId: string, companyId: string | null = null, title = 'Caso do áudio'): Promise<string> {
  const c = await Conversation.create({ user_id: userId, company_id: companyId, title, is_favorite: false } as any)
  return c.get('id') as string
}

export function enviar(
  app: FastifyInstance,
  auth: Record<string, string>,
  conversationId: string,
  arquivo: { buffer: Buffer; filename?: string; contentType?: string },
  query = ''
) {
  const body = multipart({}, { file: { buffer: arquivo.buffer, filename: arquivo.filename ?? 'ligacao.wav', contentType: arquivo.contentType ?? 'audio/wav' } })
  return app.inject({
    method: 'POST',
    url: conversationId ? `${BASE}/?conversation_id=${conversationId}${query}` : `${BASE}/${query.replace(/^&/, '?')}`,
    headers: { ...auth, ...body.headers },
    payload: body.payload,
  })
}
