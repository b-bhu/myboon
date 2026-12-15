import bs58 from 'bs58';
import type { MarketHistory } from '@myboon/shared/market-data';
import { SOL_MINT, SOL_POOL, type TimelinePage } from '@myboon/shared/latest-updates';
import type { TokenContext } from '@myboon/shared/tokens';

export const validMint = (mint: unknown): mint is string =>
  typeof mint === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint);

export function isTokenAddress(mint: unknown): mint is string {
  return validMint(mint) && bs58.decode(mint).length === 32;
}

export function tokenRoute(mint: unknown) {
  return isTokenAddress(mint) ? { pathname: '/token/[mint]' as const, params: { mint } } : null;
}

export function publicUpdates(timeline: TimelinePage, mint: string) {
  return timeline.updates.filter(row => row.asset?.mint === mint || row.assets?.some(asset => asset.mint === mint));
}

export function checkedContext(result: TokenContext, mint: string, part: string) {
  if (result?.mint !== mint || result.part !== part || !Array.isArray(result.rows)) return null;
  if (!Number.isFinite(result.fetchedAt) || typeof result.stale !== 'boolean' || typeof result.source !== 'string'
    || [result.name, result.symbol, result.note].some(value => value != null && typeof value !== 'string')
    || !result.rows.every(row => row && typeof row.name === 'string' && typeof row.value === 'string'
      && (row.address == null || typeof row.address === 'string'))) return null;
  return result;
}

export function tokenOverview(data: TokenContext | null | undefined, mint: string) {
  const context = data ? checkedContext(data, mint, 'overview') : null;
  const name = context?.name?.trim();
  const symbol = context?.symbol?.trim();
  const title = name && symbol && name !== symbol ? name + ' · ' + symbol
    : name || symbol || mint.slice(0, 4) + '…' + mint.slice(-4);
  const pool = context?.rows.find(row => row.address)?.address;
  return { context, title, pool };
}

function closePrice(price: number, digits: number) {
  const rounded = Number(price.toPrecision(digits));
  return '$' + (rounded < 0.000001 ? rounded.toString() : rounded.toLocaleString('en-US', { maximumSignificantDigits: digits }));
}

export function closeRange(min: number, max: number) {
  if (!(min > 0 && max >= min && Number.isFinite(max))) return 'Unavailable';
  for (const digits of [5, 7]) {
    const low = closePrice(min, digits);
    const high = closePrice(max, digits);
    if (low !== high) return low + ' – ' + high;
    if (min === max) return low;
  }
  return '≈' + closePrice(min, 7);
}

export function observationTime(at: number | string) {
  return new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function holderDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day))) return day;
  return new Date(day).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export const HOUR = 3600000;

const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

export function historyInstrument(mint: string) {
  return mint === SOL_MINT ? 'solana:pool:' + SOL_POOL : 'solana:token:' + mint;
}

export function hourlyCloses(data: MarketHistory, mint: string, end: number) {
  if (data.instrument !== historyInstrument(mint) || data.baseAddress !== mint
    || (mint === SOL_MINT && data.quoteAddress !== USDC_MINT) || data.interval !== '1h'
    || data.currency !== 'USD' || Date.parse(data.from) !== end - 24 * HOUR || Date.parse(data.to) !== end
    || !(Date.parse(data.asOf) >= end) || !Array.isArray(data.points) || data.points.length > 24
    || !['complete', 'partial'].includes(data.coverage)) return null;
  let previous = end - 24 * HOUR;
  for (const point of data.points) {
    const time = Date.parse(point?.time);
    if (!(time > previous && time <= end && time % HOUR === 0 && Number.isFinite(point.close) && point.close > 0)) return null;
    previous = time;
  }
  return data.points;
}
