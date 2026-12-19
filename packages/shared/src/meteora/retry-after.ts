// A retry hint is a minimum delay. Callers skip the retry if it exceeds
// their budget instead of shortening it and hitting the provider early.
export function retryAfterMs(header: string | null): number {
  const value = header?.trim()
  if (!value) return 0
  if (/^\d+$/.test(value)) return Number(value) * 1000
  const at = Date.parse(value)
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : 0
}
