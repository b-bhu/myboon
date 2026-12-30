import { HYPERLIQUID_INFO_URL } from '../hyperliquid.js';
import { isEntityId } from '../profile.js';
import { MINUTE, positive, time, validSchedule, type Instrument, type Point, type Reason } from './anchors.js';

export type Range = { from: number; to: number };
export type Adapter = (instrument: Instrument, range: Range, signal: AbortSignal) => Promise<Point[]>;
export type Adapters = Record<Instrument['provider'], Adapter>;
const key = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9][\w.:-]{0,119}$/.test(x);

export function verified(m: Instrument): boolean {
  if (!m || m.verified !== true || !isEntityId(m.assetId) || m.assetId !== m.assetId.toLowerCase() ||
      !key(m.instrumentId) || !key(m.baseUnit) ||
      !key(m.venue) || !key(m.currency) || !['bitcoin','crypto','other'].includes(m.kind) ||
      !validSchedule(m.schedule)) return false;
  if (m.provider === 'hyperliquid') return m.venue === 'hyperliquid' && m.market === 'perp' &&
    m.currency === 'USD' && !m.network && !m.contract;
  return m.provider === 'coingecko' && m.market === 'spot' && m.venue === 'coingecko' &&
    /^[A-Z]{3,6}$/.test(m.currency) && /^[a-z0-9][a-z0-9-]*$/.test(m.instrumentId) &&
    ((m.network === undefined && m.contract === undefined) || (key(m.network) && key(m.contract)));
}

export const instrumentKey = (m: Omit<Instrument, 'kind' | 'schedule' | 'verified' | 'assetId' | 'baseUnit'>) =>
  [m.provider, m.venue, m.market, m.instrumentId, m.currency, m.network ?? '', m.contract ?? ''].join('|');

export function exactMapping(assetId: string, registry: Instrument[]): Instrument | undefined {
  // PostgreSQL treats UUID case variants as one key. Count aliases before
  // validating the single canonical mapping so none can shadow another.
  if (!isEntityId(assetId) || assetId !== assetId.toLowerCase()) return;
  const matches = registry.filter(m => isEntityId(m?.assetId) && m.assetId.toLowerCase() === assetId);
  if (matches.length !== 1 || !verified(matches[0])) return;
  const [m] = matches;
  if (registry.some(other => other !== m && other?.provider === m.provider && other.instrumentId === m.instrumentId)) return;
  return m;
}

const num = (v: unknown) => typeof v === 'number' ? v :
  typeof v === 'string' && /^\d+(?:\.\d+)?$/.test(v) ? Number(v) : NaN;

export function marketAdapters(clock: () => number, request = fetch, proKey?: string): Adapters {
  return {
    async hyperliquid(m, range, signal) {
      const response = await request(HYPERLIQUID_INFO_URL, {
        method: 'POST', redirect: 'error', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'candleSnapshot', req: {
          coin: m.instrumentId, interval: '5m', startTime: range.from, endTime: range.to,
        } }),
      });
      if (!response.ok) throw Error('Market request failed');
      const rows: unknown = await response.json();
      if (!Array.isArray(rows)) throw Error('Invalid candles');
      const retrievedAt = clock();
      return rows.flatMap(c => {
        if (c?.s !== m.instrumentId || c.i !== '5m' || !time(c.t) || !time(c.T) ||
            c.T + 1 - c.t !== 5 * MINUTE || c.T + 1 > range.to) return [];
        const volume = num(c.v);
        return [{ at: c.T + 1, price: num(c.c), retrievedAt, reference: 'hl:' + m.instrumentId + ':' + c.t,
          candle: { start: c.t, open: num(c.o), high: num(c.h), low: num(c.l),
            volume: Number.isFinite(volume) && volume >= 0 ? volume : null, unit: m.baseUnit } }];
      });
    },
    async coingecko(m, range, signal) {
      // Only the verified CoinGecko ID selects the series. Never use the display symbol.
      const base = proKey ? 'https://pro-api.coingecko.com' : 'https://api.coingecko.com';
      const url = new URL('/api/v3/coins/' + m.instrumentId + '/market_chart/range', base);
      url.search = new URLSearchParams({ vs_currency: m.currency.toLowerCase(),
        from: String(Math.floor(range.from / 1000)), to: String(Math.floor(range.to / 1000)) }).toString();
      const response = await request(url, { signal, redirect: 'error',
        headers: proKey ? { 'x-cg-pro-api-key': proKey } : {} });
      if (!response.ok) throw Error('Market request failed');
      const data = await response.json() as { prices?: unknown };
      if (!Array.isArray(data?.prices)) throw Error('Invalid prices');
      const retrievedAt = clock();
      // total_volumes is rolling 24h volume, never an interval measurement.
      return data.prices.flatMap(pair => Array.isArray(pair) && time(pair[0]) && pair[0] <= range.to ?
        [{ at: pair[0], price: num(pair[1]), retrievedAt, reference: 'cg:' + m.instrumentId + ':' + pair[0] }] : []);
    },
  };
}

export type Series = { points: Point[]; failure?: Reason };
export async function readSeries(m: Instrument, range: Range, adapter: Adapter, timeoutMs: number, clock: () => number): Promise<Series> {
  if (!verified(m)) return { points: [], failure: 'no_mapping' };
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(Error('Timeout')); }, timeoutMs);
    });
    const rows = await Promise.race([adapter(m, range, controller.signal), deadline]);
    const retrievedBy = clock();
    const dedup = new Map<number, Point>();
    for (const p of rows) {
      if (!p || !time(p.at) || !time(p.retrievedAt) || p.at > range.to || p.at < range.from ||
          p.at > p.retrievedAt || p.retrievedAt > retrievedBy || !positive(p.price) || !p.reference ||
          (p.candle && (!time(p.candle.start) || p.candle.start >= p.at))) continue;
      const prior = dedup.get(p.at);
      if (!prior || prior.retrievedAt < p.retrievedAt) dedup.set(p.at, p);
    }
    return { points: [...dedup.values()].sort((a,b) => a.at - b.at), failure: rows.length && !dedup.size ? 'malformed' : undefined };
  } catch {
    return { points: [], failure: controller.signal.aborted ? 'timeout' : 'provider_failed' };
  } finally { clearTimeout(timer); }
}
