import sequelize from '../../db.js'
import type AudioEvidence from '../../models/AudioEvidence.js'
import type AudioJob from '../../models/AudioJob.js'
import ConversationDocuments from '../../models/conversation_documents.js'
import Documents from '../../models/documents.js'
import { AudioEvidenceRepository } from '../../repositories/AudioEvidenceRepository.js'
import { AudioTranscriptRepository, autoLabel } from '../../repositories/AudioTranscriptRepository.js'
import { MinioService } from '../Minioservice.js'
import { RagClient } from '../rag/RagClient.js'
import { RagCallError } from '../rag/ragErrors.js'
import { formatTimestamp } from '../../utils/timestamp.js'
import { Logger } from '../../utils/logger.js'
import { TransientJobError, type JobHandler } from './AudioWorker.js'

const log = new Logger()
const TXT_MIME = 'text/plain'

export interface TranscriptTextInput {
  originalName: string
  durationMs: number
  sha256: string
  speakers: Array<{ speaker_key: string; auto_label: string; display_name: string | null }>
  segments: Array<{ start_ms: number; speaker_key: string; text: string; inaudible: boolean }>
}

/** Nome exibido do falante: o nome dado na revisão ou o rótulo automático ("Falante 2"). */
export function speakerName(key: string, speakers: TranscriptTextInput['speakers']): string {
  const s = speakers.find((x) => x.speaker_key === key)
  return s?.display_name?.trim() || s?.auto_label || autoLabel(key)
}

/** Texto do trecho: `[inaudível]` no lugar da fala ininteligível (com o que tiver sido entendido). */
export function segmentText(s: { text: string; inaudible: boolean }): string {
  const texto = s.text.trim()
  if (!s.inaudible) return texto
  return texto ? `${texto} [inaudível]` : '[inaudível]'
}

/**
 * TXT enviado ao RAG (research R6): cabeçalho com nome, duração e hash, e uma linha por trecho
 * `[hh:mm:ss] Nome do falante: texto`. A minutagem entre colchetes é o que a IA cita.
 */
export function buildTranscriptText(input: TranscriptTextInput): string {
  const linhas = [
    `Transcrição revisada do áudio "${input.originalName}"`,
    `Duração: ${formatTimestamp(input.durationMs)}`,
    `SHA-256 do arquivo original: ${input.sha256}`,
    'Cada linha começa com a minutagem [hh:mm:ss] do início da fala no áudio.',
    '',
    ...input.segments.map((s) => `[${formatTimestamp(s.start_ms)}] ${speakerName(s.speaker_key, input.speakers)}: ${segmentText(s)}`),
  ]
  return `${linhas.join('\n')}\n`
}

/** Falha do RAG que vale repetir (fora do ar, limite, resposta incerta). */
function transitoria(err: unknown): boolean {
  if (err instanceof RagCallError) return err.operationStatus === 'retryable' || err.operationStatus === 'uncertain'
  return true
}

/**
 * Spec 007 — handler do job `reindex` (US3, research R6): a transcrição revisada vira documento do
 * RAG ligado só à conversa de origem (clarificação 2). Cada nova gravação troca o documento:
 * o novo é indexado primeiro e o antigo apagado depois, para a conversa nunca ficar sem ele.
 */
export const AudioRagIndexer: JobHandler & {
  unindex(audio: AudioEvidence): Promise<void>
} = {
  async run(job: AudioJob): Promise<void> {
    const audio = await AudioEvidenceRepository.findById(job.audio_id)
    if (!audio || audio.status !== 'revisado') return // excluído, ou revisão substituída por reprocessamento

    const revisada = await AudioTranscriptRepository.find(audio.id, 'revised')
    if (!revisada) return
    const [trechos, falantes] = await Promise.all([
      AudioTranscriptRepository.segments(revisada.id),
      AudioTranscriptRepository.speakers(audio.id),
    ])
    const texto = buildTranscriptText({
      originalName: audio.original_name,
      durationMs: audio.duration_ms,
      sha256: audio.sha256,
      speakers: falantes,
      segments: trechos,
    })
    const buffer = Buffer.from(texto, 'utf8')
    const storageKey = `users/${audio.owner_id}/audios/${audio.id}/transcricao.txt`
    const nome = `Transcrição - ${audio.original_name.replace(/\.[^.]+$/, '')}.txt`.slice(0, 200)

    await MinioService.uploadObjeto(storageKey, buffer, TXT_MIME)

    let ragDocumentId: string
    try {
      const resposta = await RagClient.documentsUpload(
        { buffer, filename: nome, mimeType: TXT_MIME },
        { userId: audio.owner_id, companyId: audio.company_id },
        nome
      )
      ragDocumentId = String(resposta['document_id'] ?? '')
      if (!ragDocumentId) throw new TransientJobError('O RAG não devolveu document_id.')
    } catch (err) {
      if (err instanceof TransientJobError) throw err
      if (transitoria(err)) throw new TransientJobError((err as Error).message, err)
      throw err
    }

    // Recarrega: o áudio pode ter sido excluído ou reprocessado enquanto o RAG indexava
    const atual = await AudioEvidenceRepository.findById(audio.id)
    if (!atual || atual.status !== 'revisado') {
      await apagarNoRag(audio, ragDocumentId, 'Transcrição descartada (áudio excluído ou reprocessado)')
      return
    }

    let antigo: string | null = null
    await sequelize.transaction(async (transaction) => {
      const existente = atual.rag_document_local_id
        ? await Documents.findOne({ where: { id: atual.rag_document_local_id } as any, transaction })
        : null
      let documentoId: string
      if (existente) {
        antigo = existente.getDataValue('rag_document_id') ?? null
        await existente.update(
          { rag_document_id: ragDocumentId, original_name: nome, file_size: buffer.length, storage_path: storageKey, processed_at: new Date() } as any,
          { transaction }
        )
        documentoId = existente.getDataValue('id')
      } else {
        const doc = await Documents.create(
          {
            user_id: atual.owner_id,
            original_name: nome,
            storage_path: storageKey,
            file_type: TXT_MIME,
            file_size: buffer.length,
            status: 'completo',
            progress: 100,
            processed_at: new Date(),
            rag_document_id: ragDocumentId,
            audio_evidence_id: atual.id,
          } as any,
          { transaction }
        )
        documentoId = doc.getDataValue('id')
        await atual.update({ rag_document_local_id: documentoId }, { transaction })
      }
      const vinculo = await ConversationDocuments.findOne({
        where: { conversation_id: atual.conversation_id, document_id: documentoId },
        transaction,
      })
      if (!vinculo) await ConversationDocuments.create({ conversation_id: atual.conversation_id, document_id: documentoId }, { transaction })
    })

    if (antigo && antigo !== ragDocumentId) await apagarNoRag(atual, antigo, 'Transcrição do áudio revisada novamente')
    log.info('[AudioRagIndexer] transcrição indexada', { audioId: audio.id, segments: trechos.length })
  },

  /** Falha definitiva: a revisão continua valendo; só fica registrado (o próximo "Salvar" tenta de novo). */
  async onFinalFailure(job: AudioJob, error: unknown): Promise<void> {
    log.error('[AudioRagIndexer] não foi possível indexar a transcrição', error as Error, { audioId: job.audio_id, jobId: job.id })
  },

  /**
   * Tira a transcrição do alcance do chat (revisão substituída ou exclusão): apaga no RAG, remove
   * a linha de `documents`, o vínculo com a conversa e o arquivo TXT.
   */
  async unindex(audio: AudioEvidence): Promise<void> {
    const docs = await Documents.findAll({ where: { audio_evidence_id: audio.id } as any })
    for (const d of docs) {
      const ragId = d.getDataValue('rag_document_id')
      if (ragId) await apagarNoRag(audio, ragId, 'Revisão da transcrição substituída por novo processamento')
    }
    await sequelize.transaction(async (transaction) => {
      const ids = docs.map((d) => d.getDataValue('id'))
      if (ids.length) {
        await ConversationDocuments.destroy({ where: { document_id: ids }, transaction })
        await Documents.destroy({ where: { id: ids } as any, transaction })
      }
      await audio.update({ rag_document_local_id: null }, { transaction })
    })
    await MinioService.deleteObject(`users/${audio.owner_id}/audios/${audio.id}/transcricao.txt`)
  },
}

async function apagarNoRag(audio: AudioEvidence, ragDocumentId: string, motivo: string): Promise<void> {
  try {
    const r = await RagClient.documentsDelete(ragDocumentId, { userId: audio.owner_id, companyId: audio.company_id }, motivo)
    if (r === 'skipped') log.warn('[AudioRagIndexer] documento antigo não removido do RAG (sem chave administrativa)', { audioId: audio.id, ragDocumentId })
  } catch (err) {
    log.error('[AudioRagIndexer] falha ao remover documento do RAG', err as Error, { audioId: audio.id, ragDocumentId })
  }
}
