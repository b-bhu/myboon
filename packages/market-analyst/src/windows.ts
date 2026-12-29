import Decimal from 'decimal.js';
import { HOUR, MINUTE, positive, time, type Instrument, type Point } from '../../entity-manager/src/market-evidence/anchors.js';
import { exactMapping, instrumentKey, type Range } from '../../entity-manager/src/market-evidence/providers.js';

export { HOUR, MINUTE, instrumentKey };
export type Reference = { assetId: string; cohort: string };
export type Target = { key: string; cohort: string; instrument: Instrument };
export type Slot = { start: number; close: number; session: number | null; index: number };
export type Window = Slot & {
  id: string; duration: 1 | 4; price: number; open: number; turnover: number; unit: string;
  retrievedAt: number; references: string[]; historical: boolean;
};
export const DAY = 24 * HOUR;
const STEP = 5 * MINUTE;

export function resolveTargets(allow: Reference[], registry: Instrument[]) {
  const targets: Target[] = [];
  const rejected: Reference[] = [];
  for (const ref of allow) {
    const m = exactMapping(ref.assetId, registry);
    if (!m || typeof ref.cohort !== 'string' || !/^[\w.-]{1,64}$/.test(ref.cohort) ||
        allow.filter(a => ref.assetId === a.assetId && ref.cohort === a.cohort).length !== 1) {
      rejected.push(ref);
      continue;
    }
    const key = [ref.cohort, ref.assetId, instrumentKey(m), m.baseUnit].join('|');
    targets.push({ key, cohort: ref.cohort, instrument: m });
  }
  return { targets, rejected };
}

// Windows always start at an actual session boundary. A short final hour is
// ineligible. Four-hour windows cannot span a holiday or overnight closure.
export function expected(m: Instrument, end: number, checkpoint: number | null): Slot[] {
  const schedule = m.schedule;
  if (schedule === 'continuous') {
    // 14 complete days strictly before the latest four-hour interval.
    const from = Math.max(checkpoint ?? end - 14 * DAY - 4 * HOUR, end - 35 * DAY);
    return Array.from({length: Math.max(0,(end - from) / HOUR)}, (_,i) => ({
      start: from + i * HOUR, close: from + (i + 1) * HOUR, session: null, index: 0,
    }));
  }
  if (end < schedule.from || end >= schedule.until) return [];
  const sessions = schedule.sessions.filter(s => s.open < end && s.close > end - 35 * DAY);
  // A short session cannot consume a place in the baseline for a later
  // slot. Start at the earliest session needed for any hourly slot.
  let first = 0;
  if (checkpoint === null) {
    const longest = Math.max(0,...sessions.map(s=>Math.floor((s.close-s.open)/HOUR)));
    const complete = sessions.filter(s=>s.close-s.open >= longest*HOUR);
    first = Math.max(0,sessions.indexOf(complete.at(-15)!));
  }
  return sessions.slice(first).flatMap(s => {
    const slots: Slot[] = [];
    for (let start = s.open, index = 0; start + HOUR <= Math.min(end, s.close); start += HOUR, index++) {
      if (start + HOUR > (checkpoint ?? 0) && start >= end - 35 * DAY)
        slots.push({ start, close: start + HOUR, session: s.open, index });
    }
    return slots;
  });
}

export function rangeFor(slots: Slot[]): Range {
  // Reserve the prior three hours so a resumed 4h window can be reconstructed.
  const first = slots[0];
  const from = Math.max(first.session ?? 0, first.start - 3 * HOUR);
  return { from, to: Math.min(slots.at(-1)!.close, from + 16 * DAY) };
}

export function collect(target: Target, slots: Slot[], points: Point[], now: number, hourlyClose: number) {
  const rows = new Map<number, Point | null>();
  const windows: Window[] = [];
  for (const p of points) {
    const c = p.candle;
    if (!c || !time(p.at) || p.at > hourlyClose || !time(p.retrievedAt) || p.retrievedAt > now ||
        p.at > p.retrievedAt || c.start !== p.at - STEP || !positive(p.price) || !positive(c.open!) ||
        !positive(c.high) || !positive(c.low) || c.high < Math.max(c.open!,p.price) ||
        c.low > Math.min(c.open!,p.price) || c.unit !== target.instrument.baseUnit ||
        c.volume === null || !Number.isFinite(c.volume) || c.volume < 0) continue;
    // Never choose between contradictory bars for the same instant.
    const prev = rows.get(p.at);
    if (prev === null || (prev && (prev.price !== p.price || prev.candle?.open !== c.open ||
        prev.candle?.volume !== c.volume))) rows.set(p.at, null);
    else rows.set(p.at,p);
  }
  for (const slot of slots) {
    for (const duration of [1,4] as const) {
      const start = slot.close - duration * HOUR;
      if (slot.session !== null && start < slot.session) continue;
      const bars: Point[] = [];
      for (let t = start + STEP; t <= slot.close; t += STEP) {
        const p = rows.get(t);
        if (!p) break;
        bars.push(p);
      }
      if (bars.length !== duration * 12) continue;
      const turnover = bars.reduce((sum,p)=>sum.plus(p.candle!.volume!),new Decimal(0)).toNumber();
      if (!Number.isFinite(turnover)) continue;
      windows.push({ ...slot, start, duration, id: [target.key, duration, slot.close].join('|'),
        price: bars.at(-1)!.price, open: bars[0].candle!.open!, turnover, unit: target.instrument.baseUnit,
        retrievedAt: Math.max(...bars.map(p=>p.retrievedAt)), references: bars.map(p=>p.reference),
        historical: slot.close <= hourlyClose - HOUR });
    }
  }
  return windows;
}
