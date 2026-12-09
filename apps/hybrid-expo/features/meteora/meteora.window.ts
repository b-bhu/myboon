/**
 * Pure window logic for the Pools toolbar (#1091): the windows the
 * dropdown offers, the default, the popover's help line and width, and
 * the Data API sort key per window and column. Plain module — no React Native, no
 * fetching — unit-tested with tsx --test (meteora.window.test.ts).
 *
 * The chosen window changes the three windowed numbers on every row, the
 * column headers ("Fees 1h", "Fee/TVL 1h", "Vol 1h"; TVL stays "now") and
 * the sort keys the Earning and Top fees segments and a column-title sort
 * use — every choice becomes a server `sort_by`, never a phone-side
 * re-sort.
 */

import type { MeteoraWindow } from '@myboon/shared/meteora';

import type { MeteoraPoolSortKey } from './meteora.rows';

/** The windows the popover offers, in mock order (#pools-window-dropdown). */
export const METEORA_WINDOWS: readonly MeteoraWindow[] = ['1h', '2h', '4h', '24h'];

/** Decided 8 Dec 2026 (Bibhu): the default window is 24h; it resets on a cold start (never stored). */
export const METEORA_DEFAULT_WINDOW: MeteoraWindow = '24h';

/**
 * The window popover's width in dp (#1109), shared by both screens (the
 * Pools header and pool detail): as wide as the popover's widest content
 * (the rows with their padding) — deliberately narrower than the mock
 * frame drew it, which the issue overrides.
 */
export const METEORA_WINDOW_POPOVER_WIDTH = 112;

/** The popover's help line — one copy, shown under the window options. */
export const METEORA_WINDOW_HELP =
  'Fees, fee/TVL and volume use this window. TVL is always current.';

/**
 * The server sort per column and window, highest first: fees → `fee_<w>`,
 * Fee/TVL → `fee_tvl_ratio_<w>`, volume → `volume_<w>`; TVL is always
 * current and sorts on `tvl` whatever the window. Every windowed key here
 * was checked against the live pools endpoint on 9 Dec 2026 — including the
 * previously unconfirmed 2h keys — and the server applied each one (page
 * order matched a client-side descending sort on the same field). A window
 * the API does not sort on would be left out of the popover; all four sort
 * today, so all four are offered.
 */
export function meteoraWindowSort(window: MeteoraWindow, column: MeteoraPoolSortKey): string {
  const field = column === 'fees'
    ? `fee_${window}`
    : column === 'feeTvl'
      ? `fee_tvl_ratio_${window}`
      : column === 'volume'
        ? `volume_${window}`
        : 'tvl';
  return `${field}:desc`;
}
