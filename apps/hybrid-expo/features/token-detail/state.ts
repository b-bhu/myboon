import type { TimelinePage } from '@myboon/shared/latest-updates';
import type { TokenContext } from '@myboon/shared/tokens';

export const validMint = (mint: unknown): mint is string =>
  typeof mint === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint);

export function tokenRoute(mint: unknown) {
  return validMint(mint) ? { pathname: '/token/[mint]' as const, params: { mint } } : null;
}

export function publicUpdates(timeline: TimelinePage, mint: string) {
  return timeline.updates.filter(row => row.asset?.mint === mint || row.assets?.some(asset => asset.mint === mint));
}

export function checkedContext(result: TokenContext, mint: string, part: string) {
  if (result?.mint !== mint || result.part !== part || !Array.isArray(result.rows)) return null;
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
