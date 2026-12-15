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
