import { parseInspectionTarget, type PolymarketInspectionTarget } from './polymarket.navigation';
import type { FastAsset } from './catalog/rounds';
import type { SaveSelection } from './watchlistState';

export type AlertSubject = Pick<SaveSelection, 'target' | 'title' | 'question' | 'label'>;
type Round = { asset: FastAsset; start: number; end: number; seriesId: number;
  reference: number | null; source: 'chainlink' | 'binance' | null };
export type AlertKind = 'probability' | 'price';
export type Reading = AlertSubject & {
  kind: AlertKind; round?: Round; cutoff: number | null;
  /** Venue time of the actual quote, and local time of the SDK eligibility read. */
  time: number; checked: number; value: number;
};
export type Alert = AlertSubject & {
  kind: AlertKind; id: string; round?: Round; cutoff: number | null;
  level: number; above: boolean; armedAt: number;
  ended?: 'reached' | 'closed';
};
export type AlertEvent = (
  | { kind: 'alert'; alert: Alert; value: number; quoteTime: number }
  | { kind: 'closing'; cutoff: number }
) & AlertSubject & { id: string; at: number };
export type AlertLedger = {
  alerts: Alert[];
  events: AlertEvent[];
  sequence: number;
  closing: boolean;
};
export type AlertStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};
export const digits = (asset: FastAsset) => asset === 'XRP' ? 4 : 2;
export function unit(item: Pick<Alert, 'kind' | 'round'>, value: number) {
  return item.kind === 'price' && item.round
    ? value.toLocaleString('en-US', { minimumFractionDigits: digits(item.round.asset), maximumFractionDigits: 8 })
      + (item.round.source === 'binance' ? ' USDT' : ' USD')
    : Number(value.toFixed(6)) + '%';
}
export function alertText(item: Alert) {
  return (item.kind === 'price' ? item.round!.asset + ' price' : item.label)
    + (item.above ? ' at or above ' : ' at or below ') + unit(item, item.level);
}
export function sameMarket(a: PolymarketInspectionTarget, b: PolymarketInspectionTarget) {
  return a.marketId === b.marketId && a.rootEventId === b.rootEventId && a.eventId === b.eventId &&
    a.version === b.version && a.conditionId.toLowerCase() === b.conditionId.toLowerCase() &&
    a.roundSlug === b.roundSlug;
}
export function sameSubject(a: AlertSubject, b: AlertSubject) {
  return sameMarket(a.target, b.target) && a.target.assetId === b.target.assetId &&
    a.target.side === b.target.side && a.label === b.label;
}
export function sameWindow(a?: Round, b?: Round, kind: AlertKind = 'price') {
  return a?.start === b?.start && a?.end === b?.end && a?.asset === b?.asset && a?.seriesId === b?.seriesId &&
    (kind !== 'price' || a?.source === b?.source && a?.reference === b?.reference);
}

const validTime = (t: number) => Number.isSafeInteger(t) && t > 0;
const validLevel = (item: Pick<Alert, 'kind' | 'round'>, level: number) => item.kind === 'probability'
  ? Number.isInteger(level) && level >= 1 && level <= 99
  : item.kind === 'price' && item.round?.source && level > 0 && Number.isFinite(level) &&
    level < Number.MAX_SAFE_INTEGER / 10 ** digits(item.round.asset) && Number(level.toFixed(digits(item.round.asset))) === level;

export function fresh(reading: Reading | null, now: number, since = 0): reading is Reading {
  if (!reading) return false;
  const { target, kind, round, checked, time, cutoff, value } = reading;
  return !!parseInspectionTarget(target) && !!round === !!target.roundSlug &&
    validTime(time) && since <= time && time <= now && now - time <= 15_000 &&
    validTime(checked) && checked <= now && now - checked <= 30_000 &&
    (cutoff == null || now < cutoff) && (!round || (time >= round.start && now < round.end)) &&
    Number.isFinite(value) && (kind === 'price' ? !!round?.source && !!round.reference && value > 0 : value >= 0 && value <= 100);
}

export function reviewAlert(raw: string, reading: Reading | null, old: Alert | undefined, now: number) {
  if (!fresh(reading, now)) throw Error('Waiting for a fresh reading. Check the source and retry.');
  const text = raw.trim();
  const price = reading.kind === 'price';
  const precision = price ? digits(reading.round!.asset) : 0;
  const level = Number(text);
  if (!/^\d+(?:\.\d+)?$/.test(text) || (text.split('.')[1]?.length ?? 0) > precision ||
      (!price && text.includes('.')) || !validLevel(reading, level)) {
    throw Error(price ? 'Enter a positive price with up to ' + precision + ' decimal places.'
      : 'Enter a whole percentage from 1 to 99.');
  }
  if (level === reading.value) throw Error('Choose a level above or below the current reading.');
  if (old && !old.ended && old.kind === reading.kind && old.level === level &&
      (price || sameSubject(old, reading))) throw Error('That alert is already active. Choose another level.');
  return { above: level > reading.value, level };
}

function storageKey(wallet: string) {
  if (!wallet.trim()) throw Error('Sign in to manage alerts.');
  return 'myboon:polymarket:alerts:v1:' + wallet.trim().toLowerCase();
}

function validSubject(item: AlertSubject) {
  return !!parseInspectionTarget(item.target) && [item.title, item.question, item.label].every(s => typeof s === 'string');
}

function validAlert(a: Alert) {
  return validSubject(a) && typeof a.id === 'string' && validTime(a.armedAt) && validLevel(a, a.level) &&
    typeof a.above === 'boolean' && (a.cutoff === null || validTime(a.cutoff)) &&
    !!a.round === !!a.target.roundSlug && (!a.round || (validTime(a.round.start) && validTime(a.round.end)
      && a.round.start <= a.armedAt && a.armedAt < a.round.end && ['BTC', 'ETH', 'SOL', 'XRP'].includes(a.round.asset)
      && validTime(a.round.seriesId) && [null, 'chainlink', 'binance'].includes(a.round.source)
      && (a.kind !== 'price' || !!a.round.reference && a.round.reference > 0 && Number.isFinite(a.round.reference))));
}

async function read(store: AlertStorage, key: string): Promise<AlertLedger> {
  const raw = await store.getItem(key);
  if (raw == null) return { alerts: [], events: [], sequence: 0, closing: false };
  const value: AlertLedger = JSON.parse(raw);
  if (!Array.isArray(value.alerts) || !Array.isArray(value.events) || typeof value.closing !== 'boolean' ||
      !Number.isSafeInteger(value.sequence) || value.sequence < 0 || !value.alerts.every(validAlert) ||
      !value.events.every(e => validSubject(e) && validTime(e.at) && typeof e.id === 'string' &&
        (e.kind === 'closing' ? validTime(e.cutoff) : e.kind === 'alert' && validAlert(e.alert) &&
          e.alert.id === e.id && sameSubject(e, e.alert) && validTime(e.quoteTime) && Number.isFinite(e.value)))) {
    throw Error('Couldn’t verify stored alerts.');
  }
  return value;
}

// Serialize every mutation for an account. Marking a trigger complete and adding
// its immutable Updates event are a single write, even across concurrent routes.
const writes = new Map<string, Promise<void>>();
const listeners = new Set<(key: string) => void>();
export function listenAlerts(wallet: string, refresh: () => void) {
  const key = storageKey(wallet);
  const notify = (changed: string) => { if (changed === key) refresh(); };
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}
export async function loadAlerts(store: AlertStorage, wallet: string) {
  const key = storageKey(wallet);
  await writes.get(key);
  return read(store, key);
}
function update(store: AlertStorage, wallet: string, apply: (ledger: AlertLedger) => boolean,
  current: () => boolean = () => true) {
  const key = storageKey(wallet);
  const task = (writes.get(key) ?? Promise.resolve()).then(async () => {
    const ledger = await read(store, key);
    if (!current() || !apply(ledger)) return false;
    await store.setItem(key, JSON.stringify(ledger));
    for (const notify of listeners) notify(key);
    return true;
  });
  const tail = task.then(() => {}, () => {});
  writes.set(key, tail);
  void tail.then(() => { if (writes.get(key) === tail) writes.delete(key); });
  return task;
}

export function setClosingAlerts(store: AlertStorage, wallet: string, enabled: boolean) {
  return update(store, wallet, state => {
    if (state.closing === enabled) return false;
    state.closing = enabled;
    return true;
  });
}

export function saveAlert(store: AlertStorage, wallet: string, raw: string, reading: Reading, reviewed: {
  above: boolean; replace?: string;
}, current?: () => boolean) {
  return update(store, wallet, ledger => {
    const { target, title, question, label, kind, round, cutoff } = reading;
    const old = ledger.alerts.find(a => a.target.marketId === target.marketId);
    if (old?.id !== reviewed.replace) throw Error('Alert changed. Review the current alert again.');
    const armedAt = Date.now();
    const { level, above } = reviewAlert(raw, reading, old, armedAt);
    if (above !== reviewed.above) throw Error('The current value changed. Review the direction again.');
    const next: Alert = { target, title, question, label, kind, round, cutoff, level, above, armedAt,
      id: 'threshold:' + ++ledger.sequence };
    if (!validAlert(next)) throw Error('Couldn’t verify this market.');
    ledger.alerts = [next, ...ledger.alerts.filter(a => a !== old)];
    return true;
  }, current);
}

export function removeAlert(store: AlertStorage, wallet: string, id: string) {
  return update(store, wallet, state => {
    const old = state.alerts.find(a => a.id === id);
    if (!old) return false;
    state.alerts = state.alerts.filter(a => a !== old);
    return true;
  });
}

export function recordObservation(store: AlertStorage, wallet: string, alert: Alert, reading: Reading,
  since: number, at: number, current?: () => boolean) {
  if (alert.ended || !sameSubject(alert, reading) || alert.kind !== reading.kind ||
      !sameWindow(alert.round, reading.round, alert.kind) || !fresh(reading, at, Math.max(since, alert.armedAt)) ||
      reading.time <= alert.armedAt || (alert.cutoff != null && alert.cutoff <= at) ||
      (alert.above ? reading.value < alert.level : reading.value > alert.level)) return Promise.resolve(false);
  return update(store, wallet, state => {
    const saved = state.alerts.find(a => a.id === alert.id);
    if (!saved || saved.ended || !sameSubject(saved, alert) || saved.kind !== alert.kind ||
        saved.above !== alert.above || saved.level !== alert.level || !sameWindow(saved.round, alert.round) ||
        saved.armedAt !== alert.armedAt || saved.cutoff !== alert.cutoff) return false;
    const { id, target, label, question, title } = saved;
    state.events.unshift({ id, target, label, question, title, kind: 'alert', at,
      value: reading.value, quoteTime: reading.time, alert: { ...saved } });
    saved.ended = 'reached';
    return true;
  }, current);
}

export function expireAlert(store: AlertStorage, wallet: string, id: string, current?: () => boolean) {
  return update(store, wallet, state => {
    const alert = state.alerts.find(a => a.id === id);
    if (!alert || alert.ended) return false;
    alert.ended = 'closed';
    return true;
  }, current);
}

export function closingEvent(subject: AlertSubject, cutoff: number | null, at: number): AlertEvent | null {
  if (subject.target.roundSlug || !cutoff || cutoff <= at || cutoff - at > 3_600_000 || !validTime(cutoff)) return null;
  const { title, question, label, target } = subject;
  return { id: 'closing:' + target.conditionId.toLowerCase() + ':' + cutoff,
    title, question, label, target, kind: 'closing', cutoff, at };
}

export function deliverClosing(store: AlertStorage, wallet: string, event: AlertEvent, current?: () => boolean) {
  return update(store, wallet, state => {
    if (event.kind !== 'closing' || !state.closing || !validSubject(event) ||
        closingEvent(event, event.cutoff, Date.now())?.id !== event.id ||
        state.events.some(e => e.id === event.id)) return false;
    state.events.unshift(event);
    return true;
  }, current);
}
