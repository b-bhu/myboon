/**
 * Pure segments logic for the Pools toolbar (#1090): the three segments
 * (Earning, Top fees, Favorites) and the list sort each one runs. Plain
 * module — no React Native, no fetching — unit-tested with tsx --test
 * (meteora.segments.test.ts).
 *
 * Earning is the fee/TVL column (the percent of liquidity earned in fees
 * for the window) and Top fees is the fees column; both sort highest first
 * through the server sort (`meteora.rows`' MeteoraPoolSortKey → the Data
 * API's `sortBy` in MeteoraPoolsScreen). Favorites is the user's starred
 * pools (#1093): it seeds the same column sort — fees, highest first — and
 * the screen re-sorts its loaded pools client-side inside the segment.
 */

import type { MeteoraPoolSortKey } from '@/features/meteora/meteora.rows';

/** The three segment ids, in mock order (docs/design/meteora.mock.html, #pools-list). */
export type MeteoraSegmentId = 'earning' | 'topFees' | 'favorites';

export interface MeteoraSegment {
  id: MeteoraSegmentId;
  /** The short label; it must fully fit at the mock's phone width. */
  label: string;
  /**
   * The column the list sorts by (highest first). On Favorites (#1093) the
   * starred pools are the segment's own list: the sort seeds the column
   * header (fees, highest first) and a column tap re-sorts inside the
   * segment.
   */
  sort: MeteoraPoolSortKey;
}

/** Labels are copy — they appear once, here. Earning is the screen's default. */
export const METEORA_SEGMENTS: readonly MeteoraSegment[] = [
  { id: 'earning', label: 'Earning', sort: 'feeTvl' },
  { id: 'topFees', label: 'Top fees', sort: 'fees' },
  { id: 'favorites', label: 'Favorites', sort: 'fees' },
];

export const METEORA_DEFAULT_SEGMENT: MeteoraSegmentId = 'earning';

/** The Favorites empty state's copy, the exact strings the issue fixes. */
export const METEORA_FAVORITES_EMPTY_TITLE = 'No favourites yet';
export const METEORA_FAVORITES_EMPTY_MESSAGE = 'Tap the star on a pool to keep it here.';

/** The one segment row for an id, falling back to the default. */
export function meteoraSegment(id: MeteoraSegmentId): MeteoraSegment {
  return METEORA_SEGMENTS.find((segment) => segment.id === id) ?? METEORA_SEGMENTS[0];
}

/** The sort a segment seeds, highest first (#1090; favorites seeds fees, #1093). */
export function meteoraSegmentSort(id: MeteoraSegmentId): MeteoraPoolSortKey {
  return meteoraSegment(id).sort;
}
