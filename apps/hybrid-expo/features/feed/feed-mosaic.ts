import type { StoryMarket } from '@myboon/shared/stories';
import type { StorySummary } from './feed.types';

/**
 * Developing-stories layout and market helpers (issue #684).
 * Discovery keeps the server's most recently updated stories first. Each
 * group leads with its freshest story and ends with two slim slots. The pinned trade
 * action still comes from the exact-slug market table below; the tiles and
 * the details price section read each story's `markets` instead.
 */

export const MOSAIC_PAGE_SIZE = 10;
export const MOSAIC_COLUMNS = 6;
export const MOSAIC_ROWS = 4;

export type MosaicTileKind = 'large' | 'tall' | 'wide' | 'slim';

export interface MosaicPlacement {
  index: number;
  kind: MosaicTileKind;
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
}

export interface MosaicPage<T> {
  items: T[];
  placements: MosaicPlacement[];
}

/** V5 virtualizes one complete horizontal band at a time. A band contains
 * one row, a pair of tall leads or one tall lead beside a stack of two. */
export type RankedPlacement = MosaicPlacement & { left: number; top: number; width: number; height: number };
export type RankedBand = {
  start: number;
  offset: number;
  length: number;
  items: StorySummary[];
  placements: RankedPlacement[];
};

const columns = 12;
const gutter = 4;
const pageSize = 30;
export const storyKey = (row: StorySummary) => row.entityId ?? row.storySlug;

/** Match the mock's container breakpoints inside the tile's border and
 * padding. Leave room for a visible interval at the reader's text scale. */
export function compactTileLayout(slot: RankedPlacement, fontScale: number, symbol: string, movement: string) {
  const lead = slot.rowSpan === 2;
  const scale = Math.max(1, fontScale);
  const padding = lead ? 12 : 8;
  const width = (slot.width - 2 * (padding + 1)) / scale;
  const title = lead ? (width > 142 ? 20 : 18) : width > 142 ? 18 : width > 88 ? 15 : 14;
  const move = width < 80 ? 11 : lead || width <= 108 ? 14 : 12;
  // Slightly overestimate the width of a monospaced character. The quote
  // takes precedence over its ticker and both take precedence over a chart.
  const movementWidth = movement.length * move * .62;
  const remaining = width - movementWidth - 4 - 3 * 11 * .62;
  const tickerWidth = symbol.length * 12 * .62 + 4;
  const ticker = width > 108 && !!symbol && tickerWidth <= remaining;
  const space = (remaining - (ticker ? tickerWidth : 0)) * scale - 4;
  const sparkWidth = slot.kind !== 'slim' && movement && width > (lead ? 142 : 124) && space >= 28
    ? Math.floor(Math.min(space, width * scale * .36, 104)) : 0;
  return { lead, padding, title, move, ticker, sparkWidth, width, stackInterval: remaining < 0 };
}

function pairWidths(first?: StorySummary, second?: StorySummary) {
  // Ranked API scores are fractions. Compare percentage points as in the
  // December replay, ignoring floating point noise at an exact threshold.
  const gap = first?.score == null || second?.score == null ? 0 : (first.score - second.score) * 100;
  return gap > 9 + 1e-12 ? [8, 4] : gap > 3 + 1e-12 ? [7, 5] : [6, 6];
}

function spanPlan(items: readonly StorySummary[], scale: number) {
  const plan = [
    [-7, -5], pairWidths(items[2], items[3]), [4, 4, 4], [-7, 5, 5],
    pairWidths(items[10], items[11]), [8, 4], [4, 4, 4], [7, 5], [5, 7],
    [4, 4, 4], [6, 6], [4, 4, 4], [12],
  ];
  if (scale >= 1.8) return plan.flat().map(span => [span < 0 ? -12 : 12]);
  if (scale > 1.3) return plan.flatMap(row => row[0] === 4 ? [[6, 6], [12]] : [row]);
  return plan;
}

/** Width is the full available viewport, including the two 16dp edges.
 * Freeze actual response boundaries (including partial or deduplicated
 * pages). Appending never changes a previous tile's position or size. */
export function rankedMosaic(
  stories: readonly StorySummary[], width: number, fontScale: number, pageEnds: readonly number[] = [],
): RankedBand[] {
  const bands: RankedBand[] = [];
  const pitch = (Math.max(width - 32, columns * gutter) + gutter) / columns;
  const scale = Math.max(1, fontScale);
  const step = Math.ceil((width < 370 || width > 480 ? 68 : 61) * scale) + gutter;
  let start = 0, offset = 0;
  for (const end of [...pageEnds, stories.length]) {
    while (start < Math.min(end, stories.length)) {
      const page = stories.slice(start, Math.min(start + pageSize, end));
      let index = 0;
      for (const row of spanPlan(page, scale)) {
        if (index === page.length) break;
        const items = page.slice(index, index + row.length);
        const stack = row[0] === -7 && row.length === 3;
        const tall = row[0]! < 0 && (!stack || items.length === 3);
        const length = step * (tall ? 2 : 1);
        let col = 0;
        const placements = items.map((_, i): RankedPlacement => {
          const lower = stack && i === 2;
          if (lower) col = 7;
          const span = i === items.length - 1 ? columns - col : Math.abs(row[i]!);
          const height = tall && row[i]! < 0 ? 2 : 1;
          const kind = height === 2 ? (index + i === 0 ? 'large' : 'tall') : span === 4 ? 'slim' : 'wide';
          const tile = {
            index: i, kind, col, row: lower ? 1 : 0, colSpan: span, rowSpan: height,
            left: col * pitch, top: lower ? step : 0, width: span * pitch - gutter, height: height * step - gutter,
          } as const;
          col += span;
          return tile;
        });
        bands.push({ start: start + index, offset, length, items, placements });
        index += items.length;
        offset += length;
      }
      start += page.length;
    }
  }
  return bands;
}

/** The first tile is visible throughout its band, even beside a stack. */
export function firstVisibleBand(bands: readonly RankedBand[], y: number) {
  return bands.find(row => row.offset + row.length - gutter > y) ?? bands.at(-1);
}

/** Find the tile by identity, or prefer its next neighbor on an equal-distance tie. */
export function restoreMosaicOffset(before: readonly RankedBand[], after: readonly RankedBand[], y: number) {
  const band = firstVisibleBand(before, y);
  if (!band || !after.length) return 0;
  const positions = new Map<string, { top: number; height: number }>();
  for (const row of after) {
    row.placements.forEach(tile => positions.set(storyKey(row.items[tile.index]!), {
      top: row.offset + tile.top, height: tile.height,
    }));
  }
  const old = before.flatMap(row => row.items);
  for (let distance = 0; distance < old.length; distance++) {
    for (const index of [band.start + distance, band.start - distance]) {
      const match = old[index] && positions.get(storyKey(old[index]!));
      if (match) return match.top + (distance ? 0 : Math.min(match.height - 1, Math.max(0, y - band.offset)));
    }
  }
  return 0;
}

export interface TopicMarketLink {
  symbol: string;
  action: string;
  assetName: string;
  /** One line on the detail, until a real causal chain exists. */
  note: string;
}

/** Exact story slugs only. A word inside a headline must not pick a market. */
const MARKET_BY_SLUG: Readonly<Record<string, TopicMarketLink>> = {
  bitcoin: {
    symbol: 'BTC-PERP',
    action: 'Trade BTC perps',
    assetName: 'Bitcoin',
    note: 'Bitcoin is the market this story follows.',
  },
  'us-iran-conflict': {
    symbol: 'WTIOIL-PERP',
    action: 'Trade WTI perps',
    assetName: 'WTI crude',
    note: 'Oil is the market most tied to this story.',
  },
};

interface TileSpec {
  kind: MosaicTileKind;
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
}

/**
 * The mock's six-column template. mosaicLayout adapts it for the available space.
 */
export const PAGE_SLOTS: readonly TileSpec[] = [
  { kind: 'large', col: 0, row: 0, colSpan: 3, rowSpan: 2 },
  { kind: 'tall', col: 3, row: 0, colSpan: 2, rowSpan: 2 },
  { kind: 'wide', col: 0, row: 2, colSpan: 2, rowSpan: 1 },
  { kind: 'wide', col: 2, row: 2, colSpan: 2, rowSpan: 1 },
  { kind: 'wide', col: 4, row: 2, colSpan: 2, rowSpan: 1 },
  { kind: 'wide', col: 0, row: 3, colSpan: 2, rowSpan: 1 },
  { kind: 'wide', col: 2, row: 3, colSpan: 2, rowSpan: 1 },
  { kind: 'wide', col: 4, row: 3, colSpan: 2, rowSpan: 1 },
  { kind: 'slim', col: 5, row: 0, colSpan: 1, rowSpan: 1 },
  { kind: 'slim', col: 5, row: 1, colSpan: 1, rowSpan: 1 },
];

/** Pinned market for an exact story slug. The display name is ignored on purpose. */
export function topicMarket(slug: string, _name?: string): TopicMarketLink | null {
  return MARKET_BY_SLUG[slug.trim().toLowerCase()] ?? null;
}

/**
 * Busiest first: the API's 7-day `eventCount` descending, then the newest
 * `updatedAt` for ties, then `storySlug` ascending for a full tie.
 */
export function rankStories(stories: readonly StorySummary[]): StorySummary[] {
  return stories.slice().sort(compareStoryActivity);
}

function compareStoryActivity(a: StorySummary, b: StorySummary): number {
  if (a.eventCount !== b.eventCount) return b.eventCount - a.eventCount;
  const aMs = Date.parse(a.updatedAt);
  const bMs = Date.parse(b.updatedAt);
  const aValid = Number.isFinite(aMs);
  const bValid = Number.isFinite(bMs);
  if (aValid !== bValid) return aValid ? -1 : 1;
  if (aValid && aMs !== bMs) return bMs - aMs;
  return a.storySlug.localeCompare(b.storySlug);
}

/**
 * Slice into groups without re-ranking the paginated discovery response.
 */
export function mosaicPages<T extends StorySummary>(items: readonly T[], serverOrder = false): MosaicPage<T>[] {
  const ranked = serverOrder ? items : rankStories(items) as T[];
  const pages: MosaicPage<T>[] = [];
  for (let first = 0; first < ranked.length; first += MOSAIC_PAGE_SIZE) {
    const slice = ranked.slice(first, first + MOSAIC_PAGE_SIZE);
    const placements = PAGE_SLOTS.slice(0, slice.length).map((slot, index) => ({
      index,
      kind: slot.kind,
      col: slot.col,
      row: slot.row,
      colSpan: slot.colSpan,
      rowSpan: slot.rowSpan,
    }));
    pages.push({ items: slice, placements });
  }
  return pages;
}

/**
 * The slim stack only needs room for a name and count. Give it a minimum
 * width on phones, then let it shrink to the original sixth on larger screens.
 * Text zoom uses the available width at the reader's preferred scale.
 */
export function mosaicLayout(placements: readonly MosaicPlacement[], width: number, fontScale: number) {
  const scale = Math.max(1, fontScale);
  const available = width / scale;
  const columns = available >= 324 ? 3 : available >= 252 ? 2 : 1;
  const stacked = placements.length === MOSAIC_PAGE_SIZE && columns === 3;
  const sideWidth = stacked ? Math.max(96 * scale, width / MOSAIC_COLUMNS) : 0;
  const leadWidth = width - sideWidth;
  const regular = stacked ? placements.slice(2, -2) : placements.slice(2).map(slot =>
    slot.kind === 'slim' ? { ...slot, kind: 'wide' as const } : slot);
  const rows: MosaicPlacement[][] = [];
  for (let i = 0; i < regular.length; i += columns) rows.push(regular.slice(i, i + columns));
  return {
    sideWidth,
    // Retain the 3:2 split where possible without squeezing the second headline.
    secondWidth: columns === 1 || placements.length < 2 ? 0 : Math.max(104 * scale, leadWidth * 0.4),
    leads: placements.slice(0, 2),
    side: stacked ? placements.slice(-2) : [],
    rows,
    columns,
  };
}

/** Markets with both a price and a 24h move, in rank order. */
export function pricedMarkets(story: Pick<StorySummary, 'markets'>): StoryMarket[] {
  return story.markets
    .filter((market) => Number.isFinite(market.price) && Number.isFinite(market.change24hPct))
    .sort((a, b) => a.rank - b.rank);
}

/** Only the story's primary market belongs on its tile, even when others have fresher quotes. */
export function shownMarket(story: Pick<StorySummary, 'markets'>): StoryMarket | null {
  return pricedMarkets(story).find((market) => market.rank === 1) ?? null;
}

/** Only large and tall tiles display a sparkline. */
export function pageSparkSymbols(pages: readonly MosaicPage<StorySummary>[], pageIndex: number): string[] {
  const page = pages[pageIndex];
  if (!page) return [];
  const symbols = new Set<string>();
  for (const placement of page.placements) {
    if (placement.kind !== 'large' && placement.kind !== 'tall') continue;
    const story = page.items[placement.index];
    if (!story) continue;
    const market = shownMarket(story);
    if (market) symbols.add(market.symbol);
  }
  return [...symbols].sort();
}

export interface TileMove {
  text: string;
  tone: 'up' | 'down' | 'dim';
}

/**
 * One-decimal tile move: `+2.8%` in the up colour, `-0.6%` in the down
 * colour, and `0.0%` dim with no sign when the move rounds to a tenth of
 * nothing.
 */
export function formatTileMove(move: number): TileMove {
  if (!Number.isFinite(move) || Math.round(Math.abs(move) * 10) === 0) {
    return { text: '0.0%', tone: 'dim' };
  }
  const text = `${Math.abs(move).toFixed(1)}%`;
  return move > 0 ? { text: `+${text}`, tone: 'up' } : { text: `-${text}`, tone: 'down' };
}

/** Smaller tiles need the full line for the name. Signed quotes still convey direction. */
export function tileShowsArrow(move: TileMove | null, kind: MosaicTileKind): boolean {
  return move !== null && move.tone !== 'dim' && kind === 'large';
}

/** The details tab to open: the `market` param's symbol when linked, else rank 1. */
export function pickDetailMarket(
  markets: readonly StoryMarket[],
  marketParam: string | null | undefined,
): StoryMarket | null {
  if (markets.length === 0) return null;
  if (marketParam) {
    const wanted = markets.find((market) => market.symbol === marketParam);
    if (wanted) return wanted;
  }
  return markets.find((market) => market.rank === 1) ?? markets[0] ?? null;
}

export function formatMarketPrice(value: number): string {
  if (!Number.isFinite(value)) return '';
  const abs = Math.abs(value);
  const digits = abs >= 1000 ? 0 : abs >= 100 ? 1 : abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6;
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function formatSignedPercent(value: number): string {
  if (!Number.isFinite(value)) return '';
  const digits = Math.abs(value).toFixed(2);
  if (value > 0) return `+${digits}%`;
  if (value < 0) return `-${digits}%`;
  return `${digits}%`;
}

export function isOfflineMessage(message: string): boolean {
  return /failed to fetch|network request failed|network error|offline|timed out|timeout|aborted|load failed/i.test(message);
}

export function sectionFailureTitle(message: string, unavailable: string): string {
  return isOfflineMessage(message) ? 'You appear to be offline' : unavailable;
}
