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
