/** Spec 007 — minutagem dos trechos: milissegundos ↔ "hh:mm:ss". */

/** 192_000 → "00:03:12" (horas sempre com 2 dígitos; o áudio tem no máximo 2 h). */
export function formatTimestamp(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':')
}

/** "00:03:12", "03:12" ou "1:02:03" → ms; null se não for uma minutagem válida. */
export function parseTimestamp(texto: string): number | null {
  const m = /^\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\s*$/.exec(texto)
  if (!m) return null
  const [h, min, s] = [Number(m[1] ?? 0), Number(m[2]), Number(m[3])]
  if (min > 59 || s > 59) return null
  return ((h * 60 + min) * 60 + s) * 1000
}

/** Encontra minutagens entre colchetes no texto: "[00:03:12]" ou "[03:12]". */
export const TIMESTAMP_IN_BRACKETS = /\[(\d{1,2}:\d{2}(?::\d{2})?)\]/g
