/** Spec 007 — tipos do contrato /api/audio-evidence (contracts/api.md). */
import type { AudioFailureReason, AudioStatus } from '../models/AudioEvidence.js'
import type { AnalysisResult, AnalysisStatus } from '../models/AudioAnalysis.js'
import type { AudioJobProgress } from '../models/AudioJob.js'
import type { TranscriptKind } from '../models/AudioTranscript.js'

export interface AudioTermsDTO {
  current_version: string
  accepted: boolean
  accepted_at: string | null
}

export interface AudioIdenticalRefDTO {
  audio_id: string
  original_name: string
  conversation_id: string
}

export interface AudioEvidenceListItemDTO {
  id: string
  original_name: string
  duration_ms: number
  size_bytes: number
  status: AudioStatus
  status_label: string
  conversation_id: string
  conversation_title: string | null
  created_at: string
  progress: AudioJobProgress | null
  failure_message: string | null
  pending_analyses: number
}

export interface AudioSpeakerDTO {
  key: string
  auto_label: string
  display_name: string | null
}

export interface AudioAnalysisSummaryDTO {
  id: string
  objective: string | null
  status: AnalysisStatus
  created_at: string
  completed_at: string | null
  based_on_revision: number
}

export interface AudioAnalysisDTO extends AudioAnalysisSummaryDTO {
  result: AnalysisResult | null
  failure_message: string | null
  usage: Record<string, unknown> | null
  cost: Record<string, unknown> | null
}

export interface AudioEvidenceDTO {
  id: string
  original_name: string
  mime_type: string
  size_bytes: number
  duration_ms: number
  sha256: string
  status: AudioStatus
  status_label: string
  failure_reason: AudioFailureReason | null
  failure_message: string | null
  detected_language: string | null
  diarization: boolean | null
  transcribed_by: string | null
  conversation_id: string
  created_at: string
  uploaded_by: { id: string; name: string | null }
  review_completed_at: string | null
  last_reviewed_at: string | null
  reviewed_by: { id: string; name: string | null } | null
  speakers: AudioSpeakerDTO[]
  revised_revision: number | null
  progress: AudioJobProgress | null
  analyses: AudioAnalysisSummaryDTO[]
  /** Só na resposta do envio, quando o mesmo arquivo já existe em outra conversa (FR-006) */
  identical_to?: AudioIdenticalRefDTO
}

export interface AudioSegmentDTO {
  position: number
  start_ms: number
  end_ms: number | null
  label: string
  speaker_key: string
  text: string
  inaudible: boolean
}

export interface AudioTranscriptDTO {
  version: TranscriptKind
  revision: number
  speakers: AudioSpeakerDTO[]
  segments: AudioSegmentDTO[]
}

/** Corpo do PUT /:id/transcript */
export interface SaveRevisionDTO {
  base_revision: number
  speakers: Array<{ key: string; display_name: string | null }>
  segments: Array<{ start_ms: number; end_ms: number | null; speaker_key: string; text: string; inaudible: boolean }>
  complete_review: boolean
}

export interface SaveRevisionResultDTO {
  revision: number
  status: AudioStatus
  reindex_queued: boolean
}

export interface DegravacaoInputDTO {
  template_id?: string | null
  include_signature?: boolean
  title?: string | null
}
