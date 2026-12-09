/**
 * Pure row-building logic for the Meteora pool list (#1089). Colors come
 * from MyBoon's shared theme, while token icons retain the venue fallback
 * behind shared token identity. No React Native imports or fetching.
 *
 * The row model is Meteora-specific — four number columns (Fees, Fee/TVL,
 * Vol, TVL) plus the two-line composition (pair line with the New word,
 * ▾ tier mark and the position dot; fee/bin step line) — because the shared
 * `MarketListRow` contract is capped at `cells: [Cell, Cell, Cell]` and
 * stays that way for Polymarket, Phoenix and Pacifica. `MeteoraPoolList`
 * renders this model; `MeteoraPoolsScreen` builds it. The three windowed
 * cells read the chosen reading window (#1091); TVL stays current.
 */

import { formatFee, formatUsdAccessible, formatUsdCompact } from '@/lib/format';
import { DEFAULT_MARKET_LIST_THEME } from '@/features/markets/venue.theme';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import { METEORA_DEFAULT_WINDOW } from '@/features/meteora/meteora.window';

import type { MeteoraPoolSummary, MeteoraWindow } from '@myboon/shared/meteora';
import type { Cell, MarketLead, MarketListTheme } from '@/features/markets/venue.contract';
import { mintRef, type TokenIdentity } from '@/lib/token-identity.core';

/** Sort keys of the four pool columns; the column header taps into these. */
export type MeteoraPoolSortKey = 'fees' | 'feeTvl' | 'volume' | 'tvl';

export interface MeteoraColumnSpec {
  key: MeteoraPoolSortKey;
  label: string;
  /**
   * True when the column follows the chosen window (the header sub-label is
   * that window); false for TVL, which is always current ('now').
   */
  windowed: boolean;
  width: number;
}

/**
 * The four number columns. The header names the chosen window ("Fees 1h"
 * and so on, #1091); TVL says "now" because it is not windowed. `apr` is
 * deliberately NOT a column — Fee/TVL is the percent of the pool's
 * liquidity earned in fees for the window.
 */
export const METEORA_COLUMNS: readonly MeteoraColumnSpec[] = [
  { key: 'fees', label: 'Fees', windowed: true, width: 50 },
  { key: 'feeTvl', label: 'Fee/TVL', windowed: true, width: 52 },
  { key: 'volume', label: 'Vol', windowed: true, width: 46 },
  { key: 'tvl', label: 'TVL', windowed: false, width: 46 },
];

export const METEORA_THEME: MarketListTheme = DEFAULT_MARKET_LIST_THEME;

/** Per-row marks the screen derives from list context (tiers, wallet positions). */
export interface MeteoraPoolRowMarks {
  /** ▾ mark: this pool's mint pair has other listed fee tiers. */
  hasOtherTiers?: boolean;
  /** Orange hint dot next to the pair name: the wallet has an open position here. */
  hasPosition?: boolean;
  /**
   * "Small" word next to the pair name (#1092): the pool sits under the
   * default liquidity floor and is only visible because the screen is on
   * "All sizes". The "New" word does not need a mark — it is the pool's
   * own `tags`.
   */
  isSmallPool?: boolean;
}

export interface MeteoraPoolRow {
  key: string;
  lead: Extract<MarketLead, { kind: 'pair' }>;
  title: string;
  /** "New" word: the Data API tagged the pool `new`. */
  isNew: boolean;
  /**
   * "Small" word (#1092): the pool is under the default liquidity floor and
   * the row shows because the list is on "All sizes".
   */
  isSmall: boolean;
  subtitle: string;
  /** Orange hint dot next to the pair name: an open wallet position. */
  hasPosition: boolean;
  /** ▾ mark: this pool's mint pair has other listed fee tiers. */
  hasOtherTiers: boolean;
  cells: [Cell, Cell, Cell, Cell];
  href: string;
  /** Required — cannot be skipped. */
  a11yLabel: string;
}

/** The pool listing's `tags` is the only "new" signal the Data API carries. */
function isNewPool(pool: MeteoraPoolSummary): boolean {
  return pool.tags.some((tag) => tag.toLowerCase() === 'new');
}

export function meteoraToRow(
  pool: MeteoraPoolSummary,
  identities: ReadonlyMap<string, TokenIdentity>,
  marks: MeteoraPoolRowMarks = {},
  /** The chosen reading window (#1091); the three windowed cells and the a11y copy follow it. */
  window: MeteoraWindow = METEORA_DEFAULT_WINDOW,
): MeteoraPoolRow {
  const xRef = mintRef(pool.tokenX.address);
  const yRef = mintRef(pool.tokenY.address);
  const xIdentity = identities.get(xRef);
  const yIdentity = identities.get(yRef);
  const windowed = pool.windows[window];

  return {
    key: pool.address,
    lead: {
      kind: 'pair',
      x: {
        identityRef: xRef,
        // Meteora's own API carries NO icon field (confirmed against their
        // docs), so identity is the only icon source a pool row has.
        identityIconUrl: xIdentity?.iconUrl ?? null,
        venueIconUrl: pool.tokenX.iconUrl,
        letter: xIdentity?.fallbackLetter ?? (pool.tokenX.symbol.charAt(0) || '?'),
        tint: METEORA_COLORS.tokenX,
      },
      y: {
        identityRef: yRef,
        identityIconUrl: yIdentity?.iconUrl ?? null,
        venueIconUrl: pool.tokenY.iconUrl,
        letter: yIdentity?.fallbackLetter ?? (pool.tokenY.symbol.charAt(0) || '?'),
        tint: METEORA_COLORS.tokenY,
      },
    },
    title: `${pool.tokenX.symbol} / ${pool.tokenY.symbol}`,
    isNew: isNewPool(pool),
    isSmall: marks.isSmallPool ?? false,
    subtitle: `${formatFee(pool.baseFeePct)} · bin ${pool.binStep}${pool.hasFarm ? ' · Farm' : ''}`,
    hasPosition: marks.hasPosition ?? false,
    hasOtherTiers: marks.hasOtherTiers ?? false,
    cells: [
      { text: formatUsdCompact(windowed.fees), width: METEORA_COLUMNS[0].width },
      { text: formatFee(windowed.feeTvl), width: METEORA_COLUMNS[1].width },
      { text: formatUsdCompact(windowed.volume), tone: 'dim', width: METEORA_COLUMNS[2].width },
      { text: formatUsdCompact(pool.tvlUsd), tone: 'dim', width: METEORA_COLUMNS[3].width },
    ],
    href: `/markets/meteora/${pool.address}`,
    a11yLabel: [
      `Open ${pool.tokenX.symbol} ${pool.tokenY.symbol} Meteora pool.`,
      `${formatFee(pool.baseFeePct)} base fee, bin step ${pool.binStep}.`,
      `${formatUsdAccessible(windowed.fees)} fees in the last ${window}.`,
      windowed.feeTvl === null
        ? null
        : `${formatFee(windowed.feeTvl)} of liquidity earned in fees in the last ${window}.`,
      `${formatUsdAccessible(pool.tvlUsd)} total liquidity.`,
      `${formatUsdAccessible(windowed.volume)} volume in the last ${window}.`,
      marks.hasPosition ? 'You have an open position in this pool.' : null,
      marks.hasOtherTiers ? 'Other fee tiers of this pair exist.' : null,
      marks.isSmallPool ? 'A small pool, under the default liquidity floor.' : null,
    ].filter((part): part is string => part !== null).join(' '),
  };
}
