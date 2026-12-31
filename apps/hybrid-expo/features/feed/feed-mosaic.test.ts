import assert from 'node:assert/strict';
import test from 'node:test';
import type { StoryMarket } from '@myboon/shared/stories';
import {
  formatSignedPercent,
  compactTileLayout,
  storyExcerpt,
  formatTileMove,
  isOfflineMessage,
  mosaicLayout,
  mosaicPages,
  rankedMosaic,
  restoreMosaicOffset,
  pageSparkSymbols,
  pickDetailMarket,
  pricedMarkets,
  rankStories,
  shownMarket,
  tileShowsArrow,
  topicMarket,
} from './feed-mosaic';
import type { StorySummary } from './feed.types';

const story = (
  slug: string,
  eventCount: number,
  overrides: Partial<StorySummary> = {},
): StorySummary => ({
  storySlug: slug,
  name: slug,
  latestDevelopment: 'Latest',
  eventCount,
  updatedAt: '2026-10-26T07:02:09.000Z',
  imageUrl: null,
  imageKind: null,
  imageAttribution: null,
  markets: [],
  ...overrides,
});

const ranked = Array.from({ length: 61 }, (_, i) => story('slug-' + i, 61 - i, {
  entityId: 'entity-' + i, selectedItemId: 'report-' + i, name: 'Long label '.repeat(40),
  score: i === 2 ? .87 : i === 3 ? .83 : .5,
}));

test('excerpts preserve abbreviated dates, titles and amounts without merging complete developments', () => {
  for (const first of [
    'The Jan. 2027 forecast did not include the $12 million payment.',
    'The Sept. 3rd vote is still pending.',
    'The bank did not approve Rs. 12.75 million in loans.',
    'The bank did not approve USD. 12.75 million in loans.',
    'Acme Inc. CEO denied the $12 million acquisition.',
    'Inflation at 3.2% vs. 3% forecast.',
    'Bitcoin beat ETH vs. SOL over 24 hours.',
    'EPS rose to $3.60 vs. $3.20 expected.',
    'SOL moved +2.5% vs. −4% for ETH.',
    'The report compared $BTC vs. $SOL.',
    'Sales rose in May.',
    'The limit rose to 500 USD.',
    'The board voted no.',
    'Sales rose.',
  ]) {
    for (const second of ['200 workers were laid off.', 'Trading stopped.']) {
      const item = story('Bank', 1, { latestDevelopment: first + ' ' + second });
      assert.equal(storyExcerpt(item), first);
    }
  }
});

test('native tile height updates reposition the reading anchor and only apply to matching content, width and type', () => {
  const rows = [story('Bank', 1, { latestDevelopment: 'Orders' + ' '.repeat(100) + 'fell.' }),
    story('Trade', 1), story('Wide', 1, { latestDevelopment: 'Ｗ'.repeat(60) }), story('Later', 1)];
  const initial = rankedMosaic(rows, 320, 2);
  const lead = compactTileLayout(rows[0]!, 288, 2, true, true);
  const measured = new Map([['Bank', { signature: lead.signature, height: lead.height + 71 }]]);
  const after = rankedMosaic(rows, 320, 2, [], measured);
  assert.equal(after[1]!.offset, initial[1]!.offset + 71);
  assert.equal(restoreMosaicOffset(initial, after, initial[1]!.offset + 15, 'Wide'), after[1]!.offset + 15);
  assert.deepEqual(rankedMosaic(rows, 390, 2, [], measured), rankedMosaic(rows, 390, 2));
  assert.deepEqual(rankedMosaic(rows, 320, 1, [], measured), rankedMosaic(rows, 320, 1));
  const updated = [story('Bank', 1), ...rows.slice(1)];
  assert.deepEqual(rankedMosaic(updated, 320, 2, [], measured), rankedMosaic(updated, 320, 2));
});

test('compact metrics reserve room for the 24h change before allocating a chart', () => {
  const short = story('North', 1, { latestDevelopment: 'Sales rose.' });
  const long = story('South', 1, { latestDevelopment: 'Regional lenders did not approve the $12.75 million infrastructure loan pending a final review.' });
  const input = [story('Lead', 1), short, long, { ...long, storySlug: 'east' }, { ...short, storySlug: 'west' }, story('End', 1)];
  const mobile = rankedMosaic(input, 390, 1);
  const slots = mobile.flatMap(b => b.placements);
  assert.deepEqual(mobile.map(b => b.items.length), [1, 2, 2, 1]);
  assert.deepEqual(mobile.flatMap(b => b.items.map(s => s.storySlug)), ['Lead', 'North', 'South', 'east', 'west', 'End']);
  assert.deepEqual(mobile.map(b => b.start), [0, 1, 3, 5]);
  assert.equal(slots[0]!.width, 358);
  assert.equal(slots[5]!.width, 358);
  assert.ok(slots[2]!.width > slots[1]!.width);
  assert.equal(slots[3]!.width > slots[4]!.width, true);
  assert.equal(slots[1]!.left, 0);
  assert.equal(slots[3]!.left, 0);
  const narrow = rankedMosaic([long], 320, 2)[0]!.placements[0]!;
  assert.equal(narrow.width, 288);
  assert.ok(narrow.height > rankedMosaic([long], 320, 1)[0]!.placements[0]!.height);
  assert.ok(narrow.height > rankedMosaic([short], 320, 2)[0]!.placements[0]!.height);
});

test('the 30-rank plan keeps the server order and uses only the two supplied score gaps', () => {
  const input = ranked.slice(0, 30).map(s => ({ ...s, name: 'Issuer', latestDevelopment: 'Orders rose.' }));
  const bands = rankedMosaic(input, 390, 1);
  assert.deepEqual(bands.flatMap(b => b.items.map(s => s.entityId)), input.map(s => s.entityId));
  assert.deepEqual(bands.map(b => b.items.length), [1, ...Array(14).fill(2), 1]);
  assert.deepEqual([bands[0]!.placements[0]!.width, bands.at(-1)!.placements[0]!.width], [358, 358]);
  for (const score of [.5, .53, .531, .59, .591, undefined]) {
    const rows = input.map((item, i) => ({ ...item, score: i === 1 ? score : .5 }));
    const [left, right] = rankedMosaic(rows, 390, 1)[1]!.placements;
    assert.ok(Math.abs(left!.width - right!.width) <= 2);
  }
  for (const width of [369, 370, 480, 481]) {
    const pair = rankedMosaic(input, width, 1)[1]!.placements;
    assert.ok(pair[0]!.left === 0 && pair[0]!.width < pair[1]!.left && Math.abs(pair[1]!.left + pair[1]!.width - width + 32) < .01);
  }
});

test('each partial page fills every cell once at phone, wide and enlarged text sizes', () => {
  for (const width of [320, 390, 600]) {
    for (const scale of [1, 1.3, 1.31, 1.79, 1.8, 2.2]) {
      for (let n = 0; n <= ranked.length; n++) {
        const rows = ranked.slice(0, n);
        const bands = rankedMosaic(rows, width, scale);
        assert.deepEqual(bands.flatMap(b => b.items.map(story => story.selectedItemId)), rows.map(s => s.selectedItemId));
        let start = 0, y = 0;
        for (const band of bands) {
          assert.equal(band.offset, y);
          assert.equal(band.start, start);
          let edge = 0;
          for (const [i, tile] of band.placements.entries()) {
            assert.equal(tile.index, i);
            assert.ok(tile.width > 0 && tile.left >= 0 && tile.left + tile.width <= width - 32 + 1e-8);
            assert.ok(tile.height > 0 && tile.top >= 0 && tile.top + tile.height <= band.length + 1e-8);
            assert.equal(Number.isFinite(tile.height), true);
            assert.equal(tile.top, 0);
            assert.ok(i === 0 ? tile.left === 0 : tile.left > edge);
            assert.ok(tile.height >= 44);
            assert.ok(band.items[i]!.entityId === rows[start + i]!.entityId);
            edge = tile.left + tile.width;
          }
          assert.ok(band.placements.length >= 1 && band.placements.length <= 2 && band.placements.length === band.items.length);
          assert.equal(Math.abs(edge - (width - 32)) < .01, true);
          y += band.length;
          start += band.items.length;
        }
      }
    }
  }
});

test('a partial stack shortens, a lone lead fills the width and appending leaves every earlier page intact', () => {
  for (const n of [1, 2, 5, 6, 8, 9, 10, 20, 29, 30]) {
    const first = rankedMosaic(ranked.slice(0, n), 390, 1);
    assert.deepEqual(rankedMosaic(ranked, 390, 1, [n, n + 15]).slice(0, first.length), first);
    assert.equal(first[0]!.placements[0]!.width, 358);
    assert.equal(first.at(-1)!.placements.length, n === 1 || n % 2 === 0 ? 1 : 2);
  }
});

test('restoration follows entity identity into the lower companion and falls back to the closest survivor', () => {
  const source = ranked.slice(0, 15);
  const before = rankedMosaic(source, 390, 1);
  const after = source.slice();
  [after[1], after[10]] = [after[10]!, { ...after[1]!, storySlug: 'renamed' }];
  const y = before[1]!.offset + 17;
  const moved = rankedMosaic(after, 390, 1);
  const destination = moved.find(b => b.items.some(s => s.entityId === source[1]!.entityId))!;
  assert.equal(restoreMosaicOffset(before, moved, y), destination.offset + 17);
  const neighbor = rankedMosaic([source[0]!, source[5]!, source[2]!], 390, 1);
  assert.equal(restoreMosaicOffset(before, neighbor, y), neighbor[1]!.offset);
  assert.equal(restoreMosaicOffset(before, rankedMosaic(ranked.slice(30), 390, 1), y), 0);
  assert.equal(restoreMosaicOffset(before, [], y), 0);
});

const market = (
  rank: 1 | 2 | 3,
  symbol: string,
  change24hPct: number | null,
  price: number | null = 12.5,
): StoryMarket => ({
  symbol,
  displaySymbol: symbol.split(':')[1] ?? symbol,
  displayName: `Name of ${symbol}`,
  rank,
  price,
  change24hPct: price === null ? null : change24hPct,
  asOf: price === null ? null : '2026-10-26T07:00:00.000Z',
});

function emptyCells(placed: { col: number; row: number; colSpan: number; rowSpan: number }[]): number {
  const grid = Array.from({ length: 4 }, () => Array.from({ length: 6 }, () => false));
  for (const tile of placed) {
    for (let y = 0; y < tile.rowSpan; y += 1) {
      for (let x = 0; x < tile.colSpan; x += 1) {
        const row = grid[tile.row + y];
        if (!row || row[tile.col + x]) throw new Error(`overlap at ${tile.col + x},${tile.row + y}`);
        row[tile.col + x] = true;
      }
    }
  }
  return grid.flat().filter((filled) => !filled).length;
}

test('rankStories puts the busiest first, ties on the newer update, full ties on slug', () => {
  const stamp = '2026-10-26T07:02:09.000Z';
  const input = [
    story('z-tie', 4, { updatedAt: stamp }),
    story('b-tie', 4, { updatedAt: stamp }),
    // Activity outranks recency; the two 9s sort newest first.
    story('stale-nine', 9, { updatedAt: '2026-10-25T07:02:09.000Z' }),
    story('fresh-nine', 9, { updatedAt: '2026-10-26T07:02:09.000Z' }),
    story('quiet', 2, { updatedAt: stamp }),
  ];
  const ranked = rankStories(input);
  assert.deepEqual(ranked.map((item) => item.storySlug), ['fresh-nine', 'stale-nine', 'b-tie', 'z-tie', 'quiet']);
  // The input list is never reordered in place.
  assert.deepEqual(input.map((item) => item.storySlug), ['z-tie', 'b-tie', 'stale-nine', 'fresh-nine', 'quiet']);
});

test('one story fills only the large slot, two fill large and tall', () => {
  assert.deepEqual(mosaicPages([story('only', 1)])[0]?.placements, [
    { index: 0, kind: 'large', col: 0, row: 0, colSpan: 3, rowSpan: 2 },
  ]);
  const pair = mosaicPages([story('a', 2), story('b', 1)]);
  assert.deepEqual(pair[0]?.placements.map((placement) => placement.kind), ['large', 'tall']);
});

test('a full page holds all ten slots in the mock layout with no overlap', () => {
  const ten = mosaicPages(Array.from({ length: 10 }, (_, index) => story(`s${index}`, 10 - index)));
  assert.deepEqual(
    ten[0]?.placements.map((placement) => [placement.index, placement.kind, placement.col, placement.row, placement.colSpan, placement.rowSpan]),
    [
      [0, 'large', 0, 0, 3, 2],
      [1, 'tall', 3, 0, 2, 2],
      [2, 'wide', 0, 2, 2, 1],
      [3, 'wide', 2, 2, 2, 1],
      [4, 'wide', 4, 2, 2, 1],
      [5, 'wide', 0, 3, 2, 1],
      [6, 'wide', 2, 3, 2, 1],
      [7, 'wide', 4, 3, 2, 1],
      [8, 'slim', 5, 0, 1, 1],
      [9, 'slim', 5, 1, 1, 1],
    ],
  );
  assert.equal(emptyCells(ten[0]?.placements ?? []), 0);
  // Slot n carries the page's n-th busiest story.
  assert.deepEqual(ten[0]?.items.map((item) => item.storySlug), Array.from({ length: 10 }, (_, index) => `s${index}`));
});

test('a 360dp phone keeps two asymmetric leads, a slim stack and two rows of three', () => {
  const [page] = mosaicPages(Array.from({ length: 10 }, (_, i) => story(String(i), i)), true);
  assert.ok(page);
  const width = 360 - 2 * 14; // StoryMosaicList padding
  const { leads, side, rows, sideWidth, secondWidth } = mosaicLayout(page.placements, width, 1);
  assert.deepEqual(leads.map(slot => slot.index), [0, 1]);
  assert.deepEqual(side.map(slot => slot.index), [8, 9]);
  assert.deepEqual(rows.map(row => row.map(slot => slot.index)), [[2, 3, 4], [5, 6, 7]]);
  assert.ok(width - secondWidth - sideWidth > secondWidth);
  assert.ok(secondWidth > sideWidth && sideWidth >= 96);
  assert.equal(mosaicLayout(page.placements, 900, 1).sideWidth, 150);
  assert.equal(mosaicLayout(page.placements, 900, 1).secondWidth, 300);
});

test('text zoom and short pages reflow without losing, duplicating or reordering any group', () => {
  const [page] = mosaicPages(Array.from({ length: 10 }, (_, i) => story(String(i), i)), true);
  assert.ok(page);
  for (const [width, scale, columns] of [[292, 1, 2], [332, 1.2, 2], [332, 1.5, 1], [383, 1, 3], [900, 2, 3]] as const) {
    for (let count = 1; count <= 10; count++) {
      const slots = page.placements.slice(0, count);
      const layout = mosaicLayout(slots, width, scale);
      assert.equal(layout.columns, columns);
      assert.ok(layout.rows.every(row => row.length > 0 && row.length <= columns));
      assert.equal(layout.side.length, columns === 3 && count === 10 ? 2 : 0);
      assert.deepEqual([...layout.leads, ...layout.rows.flat(), ...layout.side].map(slot => slot.index),
        slots.map(slot => slot.index));
      if (columns === 1 || count < 2) assert.equal(layout.secondWidth, 0);
      else assert.ok(layout.secondWidth >= 104 * scale);
    }
  }
});

test('pages split by ten with fixed tiles: one leftover large, three keep the first slots', () => {
  const eleven = mosaicPages(Array.from({ length: 11 }, (_, index) => story(`s${index}`, 11 - index)));
  assert.equal(eleven.length, 2);
  assert.equal(eleven[0]?.items.length, 10);
  assert.equal(eleven[1]?.items.length, 1);
  assert.deepEqual(eleven[1]?.placements, [
    { index: 0, kind: 'large', col: 0, row: 0, colSpan: 3, rowSpan: 2 },
  ]);

  const pages = mosaicPages(Array.from({ length: 23 }, (_, index) => story(`s${index}`, 23 - index)));
  assert.deepEqual(pages.map((page) => page.items.length), [10, 10, 3]);
  const last = pages[2]?.placements.map((placement) => placement.kind);
  assert.deepEqual(last, ['large', 'tall', 'wide']);
  assert.equal(pages[2]?.placements[0]?.colSpan, 3);
  assert.equal(pages[2]?.placements[0]?.rowSpan, 2);
  assert.equal(emptyCells(pages[2]?.placements ?? []), 24 - (6 + 4 + 2));
});

test('the busiest story on every page takes the large slot', () => {
  // API order is loud-quiet-loud: ranking must flip it.
  const ranked = mosaicPages([
    story('quiet', 1),
    story('loud', 99),
    story('middle', 50),
  ]);
  assert.deepEqual(ranked[0]?.items.map((item) => item.storySlug), ['loud', 'middle', 'quiet']);
  assert.equal(ranked[0]?.placements[0]?.kind, 'large');

  const spread = mosaicPages(Array.from({ length: 23 }, (_, index) => story(`s${index}`, 30 - index)));
  assert.ok(spread.every((page) => page.items[0]?.eventCount === Math.max(...page.items.map((item) => item.eventCount))));
  assert.ok(spread.every((page) => page.placements[0]?.kind === 'large'));
});

test('pricedMarkets keeps priced markets in rank order and skips stale ones', () => {
  const priced = pricedMarkets(story('a', 3, {
    markets: [
      market(3, 'SOL', -0.9),
      market(1, 'BTC', 2.8),
      // An unpriced rank 2 (stale snapshot) never reaches the cycle.
      market(2, 'STALE', 5, null),
      market(2, 'ETH', 0.5),
    ],
  }));
  assert.deepEqual(priced.map((item) => item.symbol), ['BTC', 'ETH', 'SOL']);
  assert.deepEqual(pricedMarkets(story('b', 1, { markets: [market(1, 'STALE', null, null)] })), []);
});

test('tiles use rank 1 regardless of market order and follow refreshed quotes', () => {
  const primary = market(1, 'BTC', 0);
  const secondary = market(2, 'ETH', 3);
  const third = market(3, 'SOL', -1);
  const markets = [secondary, primary, third];
  assert.equal(shownMarket({ markets }), primary);
  const refreshed = market(1, 'BTC', -2);
  assert.equal(shownMarket({ markets: [secondary, refreshed] }), refreshed);
  assert.equal(pickDetailMarket(markets, secondary.symbol), secondary);
  assert.equal(pickDetailMarket(markets, third.symbol), third);
  assert.deepEqual(markets, [secondary, primary, third]);
});

test('tiles omit the quote when the primary is absent or incomplete, even with a priced alternative', () => {
  const secondary = market(2, 'ETH', 3);
  assert.equal(shownMarket({ markets: [] }), null);
  assert.equal(shownMarket({ markets: [secondary] }), null);
  for (const primary of [
    market(1, 'BTC', null, null),
    market(1, 'BTC', null),
    market(1, 'BTC', NaN),
    market(1, 'BTC', 1, Infinity),
  ]) {
    const markets = [secondary, primary];
    assert.equal(shownMarket({ markets }), null);
    assert.equal(pickDetailMarket(markets, secondary.symbol), secondary);
  }
});

test('pageSparkSymbols prefetches only visible lead primaries and deduplicates across tiles', () => {
  const lead = story('btc', 9, { markets: [market(1, 'BTC', 2.8), market(2, 'ETH', 0.5)] });
  const second = story('oil', 4, { markets: [market(1, 'WTIOIL', -0.9)] });
  const wide = story('quiet', 1, { markets: [market(1, 'SOL', 0.2)] });
  const stale = story('stale', 1, { markets: [market(1, 'BTC', null), market(2, 'ETH', 3)] });
  const pages = mosaicPages([lead, second, ...Array(8).fill(wide), lead, lead], true);
  assert.deepEqual(pageSparkSymbols(pages, 0), ['BTC', 'WTIOIL']);
  assert.deepEqual(pageSparkSymbols(pages, 1), ['BTC']);
  assert.deepEqual(pageSparkSymbols(mosaicPages([stale]), 0), []);
  assert.deepEqual(pageSparkSymbols(pages, 5), []);
  assert.deepEqual(pageSparkSymbols([], 0), []);
});

test('formatTileMove colours one-decimal moves and dims a 0.0 move', () => {
  assert.deepEqual(formatTileMove(2.84), { text: '+2.8%', tone: 'up' });
  assert.deepEqual(formatTileMove(-0.61), { text: '-0.6%', tone: 'down' });
  assert.deepEqual(formatTileMove(0.04), { text: '0.0%', tone: 'dim' });
  assert.deepEqual(formatTileMove(-0.04), { text: '0.0%', tone: 'dim' });
});

test('only the largest tile reserves headline space for an arrow', () => {
  const up = formatTileMove(2.84);
  const down = formatTileMove(-0.61);
  const dim = formatTileMove(0.04);
  assert.equal(tileShowsArrow(up, 'slim'), false);
  assert.equal(tileShowsArrow(down, 'slim'), false);
  assert.equal(tileShowsArrow(dim, 'slim'), false);
  assert.equal(tileShowsArrow(up, 'large'), true);
  assert.equal(tileShowsArrow(down, 'tall'), false);
  assert.equal(tileShowsArrow(up, 'wide'), false);
  // A dim move shows no arrow on any tile, and no move means no arrow.
  assert.equal(tileShowsArrow(dim, 'large'), false);
  assert.equal(tileShowsArrow(null, 'wide'), false);
  assert.equal(tileShowsArrow(null, 'slim'), false);
});

test('pickDetailMarket opens the market param tab, else rank 1', () => {
  const markets = [market(1, 'BTC', 2.8), market(2, 'ETH', 0.5), market(3, 'SOL', -0.9)];
  assert.equal(pickDetailMarket(markets, 'ETH')?.symbol, 'ETH');
  assert.equal(pickDetailMarket(markets, 'nope')?.symbol, 'BTC');
  assert.equal(pickDetailMarket(markets, null)?.symbol, 'BTC');
  assert.equal(pickDetailMarket([], undefined), null);
});

test('topicMarket matches exact slugs and ignores words in the name', () => {
  assert.equal(topicMarket('bitcoin', 'Bitcoin')?.symbol, 'BTC-PERP');
  assert.equal(topicMarket('bitcoin', 'Bitcoin')?.action, 'Trade BTC perps');
  assert.equal(topicMarket('us-iran-conflict', 'U.S.–Iran Conflict')?.symbol, 'WTIOIL-PERP');
  assert.equal(topicMarket('us-iran-conflict', 'U.S.–Iran Conflict')?.assetName, 'WTI crude');
  assert.equal(topicMarket('sol-etf', 'SOL ETF'), null);
  assert.equal(topicMarket('spy-ring', 'Russian Spy Ring'), null);
  assert.equal(topicMarket('pound-note', 'Pound of flesh'), null);
  assert.equal(topicMarket('iran-nuclear', 'Iran nuclear talks'), null);
  assert.equal(topicMarket('weather', 'Weekend weather'), null);
});

test('offline copy and percents', () => {
  assert.equal(isOfflineMessage('Failed to fetch'), true);
  assert.equal(isOfflineMessage('Stories request failed (500)'), false);
  assert.equal(formatSignedPercent(2.4), '+2.40%');
  assert.equal(formatSignedPercent(-1.2), '-1.20%');
});
