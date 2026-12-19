import { AudioReviewRequiredError } from '../../errors/errors.js'
import Profile from '../../models/profile.js'
import { AudioEventRepository } from '../../repositories/AudioEventRepository.js'
import { AudioTranscriptRepository } from '../../repositories/AudioTranscriptRepository.js'
import type { DegravacaoInputDTO } from '../../dtos/AudioEvidenceDTO.js'
import { formatTimestamp } from '../../utils/timestamp.js'
import { CompanyAccessGuard } from '../CompanyAccessGuard.js'
import { GeneratedDocumentService, type GeneratedDocumentDTO } from '../GeneratedDocumentService.js'
import { TitleSuggester } from '../docx/TitleSuggester.js'
import { AudioEvidenceService } from './AudioEvidenceService.js'
import { segmentText, speakerName } from './AudioRagIndexer.js'

export interface DegravacaoMarkdownInput {
  originalName: string
  durationMs: number
  sizeBytes: number
  uploadedAt: Date
  sha256: string
  transcribedBy: string | null
  reviewerName: string | null
  reviewedAt: Date
  speakers: Array<{ speaker_key: string; auto_label: string; display_name: string | null }>
  segments: Array<{ start_ms: number; speaker_key: string; text: string; inaudible: boolean }>
}

/** Texto do usuário dentro do markdown: sem virar título, lista, tabela ou formatação. */
export function escapeMarkdown(texto: string): string {
  return texto
    .replace(/[\\`*_{}[\]<>#|~]/g, (c) => `\\${c}`)
    .replace(/^(\s*)([-+])(\s)/, '$1\\$2$3')
    .replace(/^(\s*)(\d+)\.(\s)/, '$1$2\\.$3')
    .replace(/\r?\n/g, ' ')
}

const dataHora = (d: Date) =>
  d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

function tamanho(bytes: number): string {
  const mb = bytes / 1_000_000
  return `${bytes.toLocaleString('pt-BR')} bytes (${mb.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB)`
}

/**
 * Corpo da degravação (FR-020/FR-021, research R13): dados do arquivo com o hash, falantes,
 * todos os trechos minutados da versão revisada e a nota sobre IA e revisão humana.
 */
export function buildDegravacaoMarkdown(i: DegravacaoMarkdownInput): string {
  const linhas: string[] = [
    '## Dados do arquivo de áudio',
    '',
    '| Campo | Valor |',
    '| --- | --- |',
    `| Nome do arquivo | ${escapeMarkdown(i.originalName)} |`,
    `| Duração | ${formatTimestamp(i.durationMs)} |`,
    `| Tamanho | ${tamanho(i.sizeBytes)} |`,
    `| Data do envio à plataforma | ${dataHora(i.uploadedAt)} |`,
    `| Hash SHA-256 do arquivo original | ${i.sha256} |`,
    '',
    '## Falantes',
    '',
    ...i.speakers.map((s) => `- ${escapeMarkdown(s.auto_label)}: ${escapeMarkdown(speakerName(s.speaker_key, i.speakers))}`),
    '',
    '## Transcrição',
    '',
  ]
  for (const s of i.segments) {
    linhas.push(`**[${formatTimestamp(s.start_ms)}] ${escapeMarkdown(speakerName(s.speaker_key, i.speakers))}:** ${escapeMarkdown(segmentText(s))}`, '')
  }
  const revisor = i.reviewerName ? ` por ${escapeMarkdown(i.reviewerName)}` : ''
  linhas.push(
    '---',
    '',
    `*Transcrição gerada automaticamente por inteligência artificial${i.transcribedBy ? ` (${escapeMarkdown(i.transcribedBy)})` : ''} ` +
      `e revisada${revisor} em ${dataHora(i.reviewedAt)}. A minutagem indica o início de cada fala no arquivo original ` +
      'identificado pelo hash SHA-256 acima, que pode ser conferido com qualquer ferramenta de cálculo de hash.*'
  )
  return linhas.join('\n')
}

/**
 * Spec 007 — exportação da degravação (US4). Usa o mesmo caminho de montagem das peças da spec 001
 * (papel timbrado, assinatura, MinIO, "Meus Documentos").
 */
export class DegravacaoService {
  static async export(
    audioId: string,
    userId: string,
    input: DegravacaoInputDTO | null
  ): Promise<{ document: GeneratedDocumentDTO; download_url: string; used_default_layout: boolean }> {
    await CompanyAccessGuard.assertActive(userId)
    const audio = await AudioEvidenceService.findOwnedOrFail(audioId, userId)
    if (audio.status !== 'revisado') throw new AudioReviewRequiredError()

    const revisada = await AudioTranscriptRepository.find(audio.id, 'revised')
    if (!revisada) throw new AudioReviewRequiredError()
    const [trechos, falantes, revisor] = await Promise.all([
      AudioTranscriptRepository.segments(revisada.id),
      AudioTranscriptRepository.speakers(audio.id),
      audio.reviewed_by ? Profile.findByPk(audio.reviewed_by, { attributes: ['nome'] }) : null,
    ])

    const markdown = buildDegravacaoMarkdown({
      originalName: audio.original_name,
      durationMs: audio.duration_ms,
      sizeBytes: audio.size_bytes,
      uploadedAt: audio.created_at,
      sha256: audio.sha256,
      transcribedBy: audio.transcribed_by,
      reviewerName: (revisor?.get('nome') as string | undefined) ?? null,
      reviewedAt: audio.last_reviewed_at ?? audio.review_completed_at ?? new Date(),
      speakers: falantes,
      segments: trechos,
    })
    const titulo =
      TitleSuggester.normalizeTitle(input?.title) ??
      TitleSuggester.normalizeTitle(`Degravação - ${audio.original_name.replace(/\.[^.]+$/, '')}`)!

    const r = await GeneratedDocumentService.assembleAndStore(userId, {
      conversationId: audio.conversation_id,
      sourceMessageId: null,
      templateId: input?.template_id,
      includeSignature: input?.include_signature,
      title: titulo,
      markdown,
      legalDocType: 'degravacao',
      audioEvidenceId: audio.id,
    })
    await AudioEventRepository.record(audio.id, userId, 'degravacao_exported', {
      generated_document_id: r.document.id,
      revision: revisada.revision,
    })
    return { document: r.document, download_url: r.download_url, used_default_layout: r.used_default_layout }
  }
}
