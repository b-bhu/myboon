/**
 * Pure carousel logic for the Pools screen (#1094): when the "Top fees ·
 * 24h" carousel shows, which pools it holds, in what order, and the active
 * page bar under a scroll. Plain module — no React Native, no fetching —
 * unit-tested with tsx --test (meteora.carousel.test.ts) and listed in
 * test:markets.
 *
 * The carousel is ALWAYS the 24h window: it never follows the reading
 * window dropdown (#1091), never repeats the list's windowed sort, and the
 * only filter it shares with the list is the liquidity floor (#1092).
 * Decided 8 Dec 2026 (Bibhu): Top fees, 24h, five pools.
 */

import { carouselIndex } from '@/features/feed/feed-home';

import type { MeteoraPoolSummary } from '@myboon/shared/meteora';
import type { MeteoraSegmentId } from '@/features/meteora/meteora.segments';

/** The pool count the carousel holds and the page bars it draws (#pools-list). */
export const METEORA_CAROUSEL_SIZE = 5;

/**
 * The one listPools sort the carousel reads — always the 24h fees, highest
 * first, whatever the chosen window and segment sort are.
 */
export const METEORA_CAROUSEL_SORT = 'fee_24h:desc';

/** The title line's copy — the mock's `.ct`, in mock wording. */
export const METEORA_CAROUSEL_TITLE = 'Top fees · 24h';
export const METEORA_CAROUSEL_HINT = 'fees · fee/TVL';

/** What the show/hide rules read: the screen state at render time. */
export interface MeteoraCarouselVisibility {
  /** The active segment; only Earning shows the carousel. */
  segment: MeteoraSegmentId;
  /** True while a search is active (the applied search query, not the keystrokes). */
  hasQuery: boolean;
  /** True when the list or the carousel read could not load. */
  failed: boolean;
}

/**
 * The show rule (#1094): only on the Earning segment, with no search and a
 * loaded list. It hides on Top fees (the list is already sorted by fees in
 * the chosen window, so the carousel would repeat its first rows), on
 * Favorites (a different set; also the segment's own empty state and its
 * starred-only loads), while a search is active (the results are the
 * point), and when the list could not load (the data on the strip is old) —
 * in every hidden case the 104px go back to the table. Loading is NOT part
 * of the rule: while a read is in flight the block shows its skeleton cards
 * (#pools-loading), so the space never jumps.
 */
export function meteoraCarouselVisible(state: MeteoraCarouselVisibility): boolean {
  return state.segment === 'earning' && !state.hasQuery && !state.failed;
}

/** The number a pool sorts on: its 24h fees; unparsable/missing sinks. */
function fees24h(pool: MeteoraPoolSummary): number {
  const value = Number(pool.fees24hUsd);
  return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
}

/**
 * The carousel's pools: sorted by 24h fees, highest first, capped at five.
 * No input mutation; a pool whose 24h fees the API did not offer sinks.
 */
export function meteoraCarouselPools(
  pools: readonly MeteoraPoolSummary[],
  size: number = METEORA_CAROUSEL_SIZE,
): MeteoraPoolSummary[] {
  return pools
    .slice()
    .sort((a, b) => fees24h(b) - fees24h(a))
    .slice(0, size);
}

/**
 * The active page bar from a horizontal scroll offset — the Feed carousel's
 * own rule (carouselIndex), centred on a snapped stride.
 */
export function meteoraCarouselPageIndex(
  offset: number,
  stride: number,
  count: number,
): number {
  return carouselIndex(offset, stride, count);
}
