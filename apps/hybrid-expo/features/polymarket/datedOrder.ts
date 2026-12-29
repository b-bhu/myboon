// https://docs.polymarket.com/trading/place-orders
// Polymarket stops matching 60 seconds before the stated GTD timestamp.
// Keep the published deadline, never move it forward to meet the minimum.
export const GTD_LEAD_MS = 180_000;
const SECURITY_MS = 60_000;

export function validGtd(expiration: number | undefined, now: number): expiration is number {
  return expiration != null && Number.isSafeInteger(expiration) && expiration > 0 &&
    expiration <= 253402300799 && expiration * 1000 - now >= GTD_LEAD_MS;
}

export function gtdTimes(expiration: number) {
  const stated = expiration * 1000;
  return { expiration, stated, effective: stated - SECURITY_MS, lastEntry: stated - GTD_LEAD_MS };
}

export function deadlineSeconds(required: number | null | undefined, cutoff?: number | null) {
  if (!required || !Number.isSafeInteger(required) || (cutoff != null && !Number.isSafeInteger(cutoff))) return;
  return Math.floor(Math.min(required, cutoff ?? required) / 1000);
}

export function legacyDeadline(required?: string | null, earlier?: string | null) {
  const time = (raw: string) => /[T ]\d\d:\d\d.*(?:Z|[+-]\d\d(?::?\d\d)?)$/i.test(raw)
    ? Date.parse(raw.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')) : NaN;
  return deadlineSeconds(time(required ?? ''), earlier ? time(earlier) : null);
}

export function expiryText(expiration: number) {
  const { stated, effective } = gtdTimes(expiration);
  const utc = (ms: number) => new Date(ms).toUTCString().replace('GMT', 'UTC');
  return 'Matching ends ' + utc(effective) + '\nStated expiry ' + utc(stated);
}
