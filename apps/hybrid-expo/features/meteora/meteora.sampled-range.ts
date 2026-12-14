import type { MarketHistory } from '@myboon/shared/market-data';

export const HOUR = 3_600_000;
export const EXPECTED = 7 * 24;
export type PoolPair = { pool: string; base: string; quote: string };

export function historyWindow(now: number) {
  const end = Math.floor(now / HOUR) * HOUR;
  return { from: new Date(end - EXPECTED * HOUR).toISOString(), to: new Date(end).toISOString() };
}

export function poolCloses(history: MarketHistory, pair: PoolPair, now: number) {
  const { from, to } = historyWindow(now);
  const direct = history.baseAddress === pair.base && history.quoteAddress === pair.quote;
  const inverse = history.baseAddress === pair.quote && history.quoteAddress === pair.base;
  if (!pair.base || !pair.quote || pair.base === pair.quote || !(direct || inverse)
    || history.instrument !== 'solana:pool:' + pair.pool || history.interval !== '1h'
    || history.currency !== 'quote' || !Array.isArray(history.points)
    || Date.parse(history.from) !== Date.parse(from) || Date.parse(history.to) !== Date.parse(to)) return null;
  const closes = new Map<number, number>();
  for (const point of history.points) {
    const at = Date.parse(point?.time);
    if (!Number.isFinite(at) || at % HOUR || at <= Date.parse(from) || at > Date.parse(to)) continue;
    if (!Number.isFinite(point.close) || point.close <= 0 || closes.has(at)) continue;
    const value = direct ? point.close : 1 / point.close;
    if (Number.isFinite(value) && value > 0) closes.set(at, value);
  }
  return closes;
}

export function sampledRange(closes: ReadonlyMap<number, number>, min: number, max: number) {
  if (!Number.isFinite(max) || !(min > 0 && max >= min) || !closes.size) return null;
  let inside = 0;
  for (const close of closes.values()) if (close >= min && close <= max) inside++;
  return { inside, valid: closes.size, gaps: EXPECTED - closes.size, share: inside / closes.size };
}

export function change24h(closes: ReadonlyMap<number, number>, now: number) {
  const end = Date.parse(historyWindow(now).to);
  const latest = closes.get(end);
  const previous = closes.get(end - 24 * HOUR);
  return latest && previous ? (latest / previous - 1) * 100 : null;
}
