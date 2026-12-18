/**
 * Pure row-building logic for the Meteora pool list (#1089). Colors come
 * from MyBoon's shared theme, while token icons retain the venue fallback
 * behind shared token identity. No React Native imports or fetching.
 *
 * The row model is Meteora-specific — the two-line composition (pair line
 * with the New word, ▾ tier mark and the position dot; fee/bin step line)
 * plus a fixed cell ORDER the sliding table's column truth depends on —
 * because the shared `MarketListRow` contract is capped at `cells: [Cell,
 * Cell, Cell]` and stays that way for Polymarket, Phoenix and Pacifica.
 * `MeteoraPoolList` renders this model; `MeteoraPoolsScreen` builds it. The
 * three windowed cells read the chosen reading window (#1091); TVL stays
 * current.
 */

import { formatFee, formatPrice, formatUsdAccessible, formatUsdCompact, NO_DATA } from '@/lib/format';
import { DEFAULT_MARKET_LIST_THEME } from '@/features/markets/venue.theme';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import { METEORA_DEFAULT_WINDOW } from '@/features/meteora/meteora.window';

import type { MeteoraPoolSummary, MeteoraWindow } from '@myboon/shared/meteora';
import type { Cell, MarketLead, MarketListTheme } from '@/features/markets/venue.contract';
import { mintRef, type TokenIdentity } from '@/lib/token-identity.core';

/**
 * Sort keys of the four sortable pool columns; the column header taps into
 * these. #1112: the four columns after them are display-only and never
 * feed a sort — the Data API's sort keys do not cover them.
 */
export type MeteoraPoolSortKey = 'fees' | 'feeTvl' | 'volume' | 'tvl';

/** Display-only column keys of the sliding table (#1112): shown, never sorted on. */
export type MeteoraPoolDisplayKey = 'price' | 'baseFee' | 'dynamicFee' | 'volatility';

/**
 * Type guard for the header taps: the spec's `key` covers both column
 * groups, and only a sortable one may reach `onSortChange`.
 */
export function isMeteoraSortableColumn(
  column: MeteoraColumnSpec,
): column is MeteoraColumnSpec & { key: MeteoraPoolSortKey } {
  return column.sortable;
}

export interface MeteoraColumnSpec {
  key: MeteoraPoolSortKey | MeteoraPoolDisplayKey;
  label: string;
  /**
   * True when the column follows the chosen window (the header sub-label is
   * that window); false for TVL, which is always current ('now').
   */
  windowed: boolean;
  width: number;
  /**
   * #1112: true for the four columns the API sorts on, false for the four
   * display-only columns whose header taps do nothing.
   */
  sortable: boolean;
  /**
   * Static sub-label for the display-only columns (#1112, the mock's
   * sliding-table header: Price 'now', Base fee 'fixed', Dyn. fee 'now',
   * Volatility '24h'). The sortable columns never read it: the three windowed
   * ones name the chosen window and TVL names 'now'.
   */
  sub?: string;
}

/**
 * The sliding table's fixed metrics (#1112, its frames in
 * docs/design/meteora.mock.html): the pinned pool column, every value
 * column and the row height. `MeteoraPoolList` builds its two panes from
 * these; `METEORA_COLUMNS`' `width` stays the generic registry's metric for
 * the first four columns, which the sliding table does not read.
 */
// Wider than the mock's 164: the fee tier and bin step now sit stacked on the
// right of the pool cell, so the name keeps room (Bibhu, 10 Dec 2026).
export const METEORA_TABLE_PINNED_WIDTH = 200;
// Was 78 with 10 dp of right padding; the gap between columns is halved (Bibhu, 10 Dec 2026).
export const METEORA_TABLE_COLUMN_WIDTH = 62;
export const METEORA_TABLE_ROW_HEIGHT = 52;

/**
 * The eight number columns in sliding order. The first four are the ones
 * the API sorts on and the generic registry draws (their `width` is the
 * registry's metric); the four after them — Price, Base fee, Dyn. fee,
 * Volatility — are display-only and ride at the sliding table's column width.
 * The header names the chosen window ("Fees 1h" and so on, #1091); TVL
 * says "now" because it is not windowed. `apr` is deliberately NOT a
 * column — Fee/TVL is the percent of the pool's liquidity earned in fees
 * for the window, and #1112's display-only APY reads `apy24hPct`.
 */
export const METEORA_COLUMNS: readonly MeteoraColumnSpec[] = [
  { key: 'fees', label: 'Fees', windowed: true, width: 50, sortable: true },
  { key: 'feeTvl', label: 'Fee/TVL', windowed: true, width: 52, sortable: true },
  { key: 'volume', label: 'Vol', windowed: true, width: 46, sortable: true },
  { key: 'tvl', label: 'TVL', windowed: false, width: 46, sortable: true },
  { key: 'price', label: 'Price', windowed: false, width: METEORA_TABLE_COLUMN_WIDTH, sortable: false, sub: 'now' },
  { key: 'baseFee', label: 'Base fee', windowed: false, width: METEORA_TABLE_COLUMN_WIDTH, sortable: false, sub: 'fixed' },
  { key: 'dynamicFee', label: 'Dyn. fee', windowed: false, width: METEORA_TABLE_COLUMN_WIDTH, sortable: false, sub: 'now' },
  { key: 'volatility', label: 'Volatility', windowed: false, width: METEORA_TABLE_COLUMN_WIDTH, sortable: false, sub: '24h' },
];

export const METEORA_THEME: MarketListTheme = DEFAULT_MARKET_LIST_THEME;

/** Per-row marks the screen derives from list context (tiers, wallet positions). */
export interface MeteoraPoolRowMarks {
  /** ▾ mark: this pool's mint pair has other listed fee tiers. */
  hasOtherTiers?: boolean;
  /** How many fee tiers of this pair are in the loaded list (the tag's number). */
  tierCount?: number;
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
  pair?: { pool: string; base: string; quote: string };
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
  /** The fee tier ("0.03%"), drawn stacked over the bin step on the right of the pool cell. */
  feeText: string;
  /** The bin step ("bin 2"), under the fee tier. */
  binText: string;
  /** The pool has a farm: the Farm word under the pair name. */
  hasFarm: boolean;
  /** Orange hint dot next to the pair name: an open wallet position. */
  hasPosition: boolean;
  /** ▾ mark: this pool's mint pair has other listed fee tiers. */
  hasOtherTiers: boolean;
  /** Fee tiers of this pair in the loaded list; the tiers tag shows it when above 1. */
  tierCount: number;
  /**
   * The sliding table's eight cells in column order (#1112): Fees, Fee/TVL,
   * Vol, TVL, Price, Base fee, Dyn. fee, APY. The generic registry's three
   * columns (meteora.adapter.ts) slice indexes 0/3/2 — that order, and the
   * first four slots, must not move.
   */
  cells: [Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell];
  href: string;
  /** Required — cannot be skipped. */
  a11yLabel: string;
}

/**
 * The pool listing's `tags` is the only "new" signal the Data API carries.
 * Shared with the tiers sheet's row notes (#1124, #pools-same-pair's "new").
 */
export function isNewPool(pool: MeteoraPoolSummary): boolean {
  return pool.tags.some((tag) => tag.toLowerCase() === 'new');
}

/**
 * APY (#1112): the yearly figure the shared `apy24hPct` carries (percent
 * units, worked out from the 24h fee/TVL). Above the 9,999% decision cap the
 * column reads ">9,999%" — the number itself would be noise at that scale.
 * Missing or malformed values render the shared no-data glyph.
 */
export function formatApyPct(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return NO_DATA;
  const apy = Number(value);
  if (!Number.isFinite(apy)) return NO_DATA;
  if (apy > 9_999) return '>9,999%';
  return formatFee(apy);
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
    pair: { pool: pool.address, base: pool.tokenX.address, quote: pool.tokenY.address },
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
    feeText: formatFee(pool.baseFeePct),
    binText: `bin ${pool.binStep}`,
    hasFarm: pool.hasFarm,
    hasPosition: marks.hasPosition ?? false,
    hasOtherTiers: marks.hasOtherTiers ?? false,
    tierCount: marks.tierCount ?? 1,
    cells: [
      { text: formatUsdCompact(windowed.fees), width: METEORA_COLUMNS[0].width },
      { text: formatFee(windowed.feeTvl), width: METEORA_COLUMNS[1].width },
      { text: formatUsdCompact(windowed.volume), tone: 'dim', width: METEORA_COLUMNS[2].width },
      { text: formatUsdCompact(pool.tvlUsd), tone: 'dim', width: METEORA_COLUMNS[3].width },
      // #1112: the display-only columns — Price as pool detail shows it
      // (the app-wide market-price formatter, $-prefixed like the USD
      // columns), the fee percents, and unavailable volatility. Same dim tone as the
      // mock's non-lead value columns.
      { text: formatPrice(pool.currentPrice), tone: 'dim', width: METEORA_TABLE_COLUMN_WIDTH },
      { text: formatFee(pool.baseFeePct), tone: 'dim', width: METEORA_TABLE_COLUMN_WIDTH },
      { text: formatFee(pool.dynamicFeePct), tone: 'dim', width: METEORA_TABLE_COLUMN_WIDTH },
      { text: NO_DATA, tone: 'dim', width: METEORA_TABLE_COLUMN_WIDTH },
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

export function sortDiscoveryPools(pools: readonly MeteoraPoolSummary[], key: MeteoraPoolSortKey,
  window: MeteoraWindow, ascending: boolean) {
  function value(pool: MeteoraPoolSummary) {
    const raw = key === 'tvl' ? pool.tvlUsd : pool.windows[window]?.[key];
    return raw != null && String(raw).trim() && Number.isFinite(Number(raw)) ? Number(raw) : null;
  }
  return [...pools].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === y) return a.address < b.address ? -1 : a.address > b.address ? 1 : 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return ascending ? x - y : y - x;
  });
}
