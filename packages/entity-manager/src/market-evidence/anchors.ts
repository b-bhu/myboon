/** All instants are UTC epoch milliseconds. Candle intervals are [start, at). */
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const WEEK = 168 * HOUR;
export type Schedule = 'continuous' | {
  verified: true; from: number; until: number;
  // Complete exchange schedule for this range, with holidays omitted.
  sessions: { open: number; close: number }[];
};
export type Instrument = {
  assetId: string; provider: 'hyperliquid' | 'coingecko'; instrumentId: string;
  market: 'perp' | 'spot'; venue: string; currency: string; baseUnit: string;
  kind: 'bitcoin' | 'crypto' | 'other'; verified: true; schedule: Schedule;
  network?: string; contract?: string;
};
export type Point = {
  at: number; price: number; retrievedAt: number; reference: string;
  candle?: { start: number; open?: number; high: number; low: number; volume: number | null; unit: string };
};
export type Reason = 'budget' | 'invalid_time' | 'no_calendar' | 'no_price' | 'stale' | 'closed' | 'incomplete'
  | 'no_mapping' | 'ambiguous_mapping' | 'malformed' | 'provider_failed' | 'timeout'
  | 'no_predecessor' | 'benchmark_missing' | 'incomparable' | 'not_applicable';
export type Measurement = { value: number | null; reason: Reason | null };
export type Anchor = {
  requestedAt: number | null; observedAt: number | null; retrievedAt: number | null;
  price: number | null; reference: string | null; resolutionMs: number | null;
  status: 'available' | 'unavailable' | 'closed' | 'stale'; reason: Reason | null; historical: boolean;
};
export const time = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 8640000000000000;
export const positive = (n: number) => Number.isFinite(n) && n > 0;
export const missing = (reason: Reason): Measurement => ({ value: null, reason });
const measure = (value: number): Measurement => Number.isFinite(value) ? { value, reason: null } : missing('malformed');

export function validSchedule(s: Schedule): boolean {
  if (s === 'continuous') return true;
  if (s?.verified !== true || !time(s.from) || !time(s.until) || s.from >= s.until || !Array.isArray(s.sessions)) return false;
  let last = s.from;
  for (const session of s.sessions) {
    if (!session || !time(session.open) || !time(session.close) || session.open < last ||
        session.open >= session.close || session.close > s.until) return false;
    last = session.close;
  }
  return true;
}

export function anchor(at: number | null, points: Point[], schedule: Schedule, failure?: Reason): Anchor {
  const empty = (reason: Reason): Anchor => ({ requestedAt: at, observedAt: null, retrievedAt: null,
    price: null, reference: null, resolutionMs: null, status: 'unavailable', reason, historical: false });
  if (at == null || !time(at)) return empty(failure ?? 'invalid_time');
  if (failure) return empty(failure);
  let closing: number | undefined;
  let opening = 0;
  if (schedule !== 'continuous') {
    if (!validSchedule(schedule) || at < schedule.from || at >= schedule.until) return empty('no_calendar');
    const session = schedule.sessions.filter(s => s.open <= at).at(-1);
    if (!session) return empty('no_calendar');
    opening = session.open;
    if (at >= session.close) closing = session.close;
  }
  const point = [...points].reverse().find(p => p.at <= (closing ?? at) && p.at >= opening &&
    (!p.candle || p.candle.start >= opening) && positive(p.price));
  if (!point || (closing && point.at !== closing)) return empty('no_price');
  const stale = !closing && at - point.at > 5 * MINUTE;
  return {
    requestedAt: at, observedAt: point.at, retrievedAt: point.retrievedAt, reference: point.reference,
    historical: point.retrievedAt > at, resolutionMs: point.candle ? point.at - point.candle.start : null,
    status: closing ? 'closed' : stale ? 'stale' : 'available', reason: closing ? 'closed' : stale ? 'stale' : null,
    price: stale ? null : point.price,
  };
}

export function change(start: Anchor, end: Anchor): Measurement {
  if (start.reason || end.reason || !positive(start.price!) || !positive(end.price!))
    return missing(start.reason ?? end.reason ?? 'no_price');
  return measure(100 * (end.price! / start.price! - 1));
}

export function windowEvidence(start: Anchor, end: Anchor, points: Point[]) {
  const changePct = change(start, end);
  const incomplete = missing(start.reason ?? end.reason ?? 'incomplete');
  const base = { start, changePct, high: incomplete, low: incomplete, volume: incomplete, unit: null as string | null };
  if (start.reason || end.reason || !start.observedAt || !end.observedAt ||
      !start.requestedAt || !end.requestedAt) return base;
  // Cron rarely lands on a candle boundary. Aggregate complete bars between
  // the two actual closes only if they cover the full requested duration.
  if (end.observedAt - start.observedAt !== end.requestedAt - start.requestedAt) return base;
  let cursor = start.observedAt;
  let high = -Infinity, low = Infinity, volume: number | null = 0;
  let unit: string | null = null;
  for (const p of points) {
    if (!p.candle || p.at <= start.observedAt || p.at > end.observedAt) continue;
    const c = p.candle;
    if (c.start !== cursor || !positive(c.high) || !positive(c.low) || c.high < p.price || c.low > p.price) return base;
    high = Math.max(high, c.high);
    low = Math.min(low, c.low);
    if (volume !== null && c.volume !== null && Number.isFinite(c.volume) && c.volume >= 0 && c.unit && (!unit || unit === c.unit)) {
      unit = c.unit;
      volume += c.volume;
    } else volume = null;
    cursor = p.at;
  }
  if (cursor !== end.observedAt || !positive(high)) return base;
  return { ...base, high: measure(high), low: measure(low), volume: volume === null ? incomplete : measure(volume), unit: volume === null ? null : unit };
}
