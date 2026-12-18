import type { MeteoraPoolSummary } from '@myboon/shared/meteora';
import type { MeteoraFilters } from './meteora.filters';

export const METEORA_SEGMENTS = [
  { id: 'all', label: 'All pairs' },
  { id: 'owned', label: 'My tokens' },
  { id: 'favorites', label: 'Saved' },
] as const;
export type MeteoraSegmentId = typeof METEORA_SEGMENTS[number]['id'];
export const METEORA_DEFAULT_SEGMENT: MeteoraSegmentId = 'all';
export const METEORA_FAVORITES_EMPTY_TITLE = 'No saved pools yet';
export const METEORA_FAVORITES_EMPTY_MESSAGE = 'Tap the star on a pool to keep it here.';

export function normalizePoolSearch(text: string) {
  const trimmed = text.trim();
  // Mint addresses are case sensitive.
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed)
    ? trimmed : trimmed.toUpperCase().split(/[\s/-]+/).join('/');
}

export function matchesDiscovery(pool: MeteoraPoolSummary, segment: MeteoraSegmentId,
  saved: ReadonlySet<string>, owned: ReadonlySet<string> | undefined,
  filters: MeteoraFilters, query: string) {
  const { tokenX: x, tokenY: y } = pool;
  if (segment === 'owned' && (!owned?.has(x.address) || !owned.has(y.address))) return false;
  if (segment === 'favorites' && !saved.has(pool.address)) return false;
  if (filters.minTvlUsd !== null && !(Number(pool.tvlUsd) >= filters.minTvlUsd)) return false;
  if (filters.farmOnly && !pool.hasFarm) return false;
  if (filters.feeTiers.length && (pool.baseFeePct == null ||
    !filters.feeTiers.includes(String(Number(pool.baseFeePct))))) return false;
  if (!query || x.address === query || y.address === query) return true;
  const needle = query.replaceAll('/', '');
  return [x.symbol + y.symbol, y.symbol + x.symbol].some(pair => pair.toUpperCase().includes(needle));
}
