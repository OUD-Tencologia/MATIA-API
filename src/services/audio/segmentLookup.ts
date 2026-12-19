/** Spec 007 — localizar trechos da transcrição revisada por minutagem (análise e citações). */

export interface LookupSegment {
  start_ms: number
  end_ms: number | null
  text: string
  inaudible: boolean
  speaker_key: string
}

/** Tolerância da conferência de minutagem (research R7). */
export const TIMESTAMP_TOLERANCE_MS = 2_000
const MAX_SEGMENT_SPAN_MS = 60_000

/**
 * Trecho que contém o instante `ms` (com tolerância): do início do trecho até o fim dele, ou até o
 * início do próximo (no máximo 60 s) quando não há fim. Os trechos estão em ordem.
 */
export function findSegmentAt(segments: LookupSegment[], ms: number, durationMs: number, tolerance = TIMESTAMP_TOLERANCE_MS): LookupSegment | null {
  // Preferência: o trecho que começa mais perto do instante (citações usam o início da fala)
  let melhor: { seg: LookupSegment; dist: number } | null = null
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]!
    // Sem fim informado: até o próximo trecho, no máximo 60 s depois do início (uma fala não dura mais)
    const fim = s.end_ms ?? Math.min(segments[i + 1]?.start_ms ?? durationMs, s.start_ms + MAX_SEGMENT_SPAN_MS)
    if (ms < s.start_ms - tolerance || ms > fim + tolerance) continue
    const dist = Math.abs(ms - s.start_ms)
    if (!melhor || dist < melhor.dist) melhor = { seg: s, dist }
  }
  return melhor?.seg ?? null
}
