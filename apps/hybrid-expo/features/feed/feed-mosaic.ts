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

/** V5 virtualizes one full-width feature, companion pair or trailing story per band. */
export type RankedPlacement = MosaicPlacement & { left: number; top: number; width: number; height: number };
export type RankedBand = {
  start: number;
  offset: number;
  length: number;
  items: StorySummary[];
  placements: RankedPlacement[];
};

const columns = 12;
const gutter = 8;
export const storyKey = (row: StorySummary) => row.entityId ?? row.storySlug;

/** Keep the first sentence verbatim, including qualifications and units. */
export function storyExcerpt(story: StorySummary) {
  const copy = story.latestDevelopment?.trim() ?? '';
  for (const match of copy.matchAll(/[.!?]+[”’"')\]]*(?=\s|$)/gu)) {
    const end = match.index! + match[0].length;
    const sentence = copy.slice(0, end);
    if (match[0] === '.') {
      const following = copy.slice(end).trimStart();
      const startsAmount = /^[+−-]?\s*(?:[$€£¥₹]\s*)?\d/u.test(following);
      // Generic capitalized words and asset symbols can end a sentence.
      const currency = /\b(?:Rs|Re|Tk|Rp|Fr|kr|USD|EUR|GBP|JPY|INR|CNY|HKD|AUD|CAD|CHF|SGD|AED)\.$/u.exec(sentence);
      if (currency && startsAmount) {
        // A currency prefix introduces its amount. A currency following an
        // amount can end the sentence, even before another numeric sentence.
        const beforeCurrency = sentence.slice(0, currency.index).trimEnd();
        if (!/\d(?:\s*(?:thousand|million|billion|trillion|lakh|crore|mn|bn|[KMBT]))?$/iu.test(beforeCurrency)) continue;
      }
      if (/\bNo\.$/u.test(sentence) && /^#?\d/u.test(following)) continue;
      // A reported month can precede a day or stand in for a month/year period.
      if (/\b(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.$/iu.test(sentence)
        && /^(?:\d{4}|\d{1,2}(?:st|nd|rd|th)?)\b/iu.test(following)) continue;
      if (/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Mt|Gen|Sen|Rep|Gov|Pres|Rev|Capt)\.$/u.test(sentence) && /^\p{Lu}/u.test(following)) continue;
      if (/\b(?:Co|Corp|Inc|Ltd|Pty|Bros)\.$/iu.test(sentence)) {
        // Corporate suffixes can be followed by an officer, division or acronym
        // that is still part of the subject of the first development.
        const continuesSubject = /^(?:\p{Ll}|[A-Z]{2,}(?:[/-][A-Z]+)*\b|(?:[A-Z]\.){2,}|(?:Chief|Chair|Chairman|Chairwoman|Chairperson|President|Vice|Director|Executive|Managing|Founder|Co-Founder|Spokesperson|Board|Group|Division|Holdings|Ltd|Inc|Corp)\b)/u.test(following);
        if (continuesSubject) continue;
      }
      // Comparisons need both sides whether the benchmark is a ticker, amount or phrase.
      if (/\bvs\.$/iu.test(sentence) && following) continue;
      if (/\b(?:etc|approx|Lakh|Cr|Mn|Bn|mln|bln|trln|oz|lb|kg|sq|ft|mg)\.$/iu.test(sentence) && /^\p{Ll}/u.test(following)) continue;
      if (/\bapprox\.$/iu.test(sentence) && startsAmount) continue;
      if (/\b(?:[a-z]\.)*[a-z]\.$/iu.test(sentence)) continue;
    }
    return sentence;
  }
  return copy;
}

// Initial bounds for unmounted rows. Native content measurements supersede these.
function wrappedLines(copy: string, width: number, size: number) {
  if (!copy) return 0;
  const capacity = Math.max(1, width / size);
  let lines = 0;
  for (const paragraph of copy.split(/\r\n|[\r\n\u2028\u2029]/u)) {
    let used = 0;
    lines++;
    for (const token of paragraph.match(/\s+|\S+/gu) ?? []) {
      let length = 0;
      for (const char of token) {
        if (char === '\t') length += 4;
        else if (char === ' ') length += .4;
        else if (/[a-z0-9.,:;'!|]/u.test(char)) length += /[mw]/u.test(char) ? .95 : .62;
        else length += 1.1;
      }
      if (used && used + length > capacity && !/^\s/u.test(token)) {
        lines++;
        used = 0;
      }
      used += length;
      if (used > capacity) {
        const extra = Math.ceil(used / capacity) - 1;
        lines += extra;
        used -= extra * capacity;
      }
    }
  }
  return lines;
}

export type RankedTileMeasurement = { signature: string; height: number };

export function compactTileLayout(story: StorySummary, width: number, fontScale: number, feature: boolean, first: boolean) {
  const scale = Math.max(1, fontScale);
  const padding = first ? 16 : width < 145 ? 10 : 13;
  const title = first ? Math.max(27, Math.min(32, Math.round(width * .083))) : width < 145 ? 18 : 20;
  const body = first ? Math.max(18, Math.min(21, Math.round(width * .0565))) : feature ? 17 : 15;
  const titleLine = Math.ceil(title * 1.14);
  const bodyLine = Math.ceil(body * 1.35);
  const gap = first ? 9 : width < 145 ? 11 : 14;
  const inner = Math.max(1, width - padding * 2);
  const fan = first ? Math.min(96, Math.round(width * .25)) : 0;
  const titleWidth = Math.max(1, inner - (fan ? fan + gap : 0));
  const excerpt = storyExcerpt(story);
  const heading = Math.max(Math.ceil(fan * 54 / 94), wrappedLines(story.name, titleWidth, title * scale) * Math.ceil(titleLine * scale));
  const caption = wrappedLines(excerpt, inner, body * scale) * Math.ceil(bodyLine * scale);
  const minimum = feature ? 140 : 112;
  const height = Math.max(minimum, padding * 2 + heading + (caption ? gap + caption : 0) + 6);
  const signature = JSON.stringify([width, scale, feature, first, story.name, excerpt]);
  return { padding, title, body, titleLine, bodyLine, gap, fan, excerpt, height, minimum, signature };
}

function spanPlan(items: readonly StorySummary[]) {
  const plan = [[columns]];
  for (let i = 1; i < items.length; i += 2) {
    const second = items[i + 1];
    if (!second) {
      plan.push([columns]);
      break;
    }
    const a = storyExcerpt(items[i]!).length, b = storyExcerpt(second).length;
    const balanced = Math.abs(a - b) <= Math.max(8, Math.max(a, b) * .15);
    plan.push(balanced ? [6, 6] : a > b ? [7, 5] : [5, 7]);
  }
  return plan;
}

/** Width is the full available viewport, including the two 16dp edges.
 * Freeze actual response boundaries (including partial or deduplicated
 * pages). Appending never changes a previous tile's position or size. */
export function rankedMosaic(
  stories: readonly StorySummary[], width: number, fontScale: number, pageEnds: readonly number[] = [],
  measurements?: ReadonlyMap<string, RankedTileMeasurement>,
): RankedBand[] {
  const bands: RankedBand[] = [];
  const pitch = (Math.max(width - 32, columns * gutter) + gutter) / columns;
  const scale = Math.max(1, fontScale);
  let start = 0, offset = 0;
  for (const end of [...pageEnds, stories.length]) {
    if (start >= Math.min(end, stories.length)) continue;
    const page = stories.slice(start, end);
    let index = 0;
    for (const row of spanPlan(page)) {
      const items = page.slice(index, index + row.length);
      const feature = index === 0;
      const height = Math.max(...row.map((span, i) => {
        const story = items[i]!;
        const layout = compactTileLayout(story, span * pitch - gutter, scale, feature, start + index === 0);
        const measured = measurements?.get(storyKey(story));
        return measured?.signature === layout.signature ? measured.height : layout.height;
      }));
      const placements = row.map((span, i): RankedPlacement => {
        const col = i === 0 ? 0 : row[0]!;
        return {
          index: i, kind: feature ? 'large' : 'wide', col, row: 0, colSpan: span, rowSpan: 1,
          left: col * pitch, top: 0, width: span * pitch - gutter, height,
        };
      });
      const length = height + gutter;
      bands.push({ start: start + index, offset, length, items, placements });
      index += items.length;
      offset += length;
    }
    start += page.length;
  }
  return bands;
}

/** Exclude the gutter when choosing the first visible band. */
export function firstVisibleBand(bands: readonly RankedBand[], y: number) {
  return bands.find(row => row.offset + row.length - gutter > y) ?? bands.at(-1);
}

/** Find the tile by identity, or prefer its next neighbor on an equal-distance tie. */
export function restoreMosaicOffset(before: readonly RankedBand[], after: readonly RankedBand[], y: number, selected?: string) {
  const band = firstVisibleBand(before, y);
  if (!band || !after.length) return 0;
  const companion = band.items.findIndex(item => storyKey(item) === selected);
  const anchor = band.start + Math.max(0, companion);
  const positions = new Map<string, { top: number; height: number }>();
  for (const row of after) {
    row.placements.forEach(tile => positions.set(storyKey(row.items[tile.index]!), {
      top: row.offset + tile.top, height: tile.height,
    }));
  }
  const old = before.flatMap(row => row.items);
  for (let distance = 0; distance < old.length; distance++) {
    for (const index of [anchor + distance, anchor - distance]) {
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
