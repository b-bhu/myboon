import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { StoryAssetLink, StoryMarket } from '@myboon/shared/stories';
import { storyActionContext } from './story-action';

import {
  MARKET_CATEGORIES,
  MARKET_CATEGORY_LABELS,
  MARKET_INTERVALS,
  changeText,
  filterByCategory,
  formatTokenPrice,
  intervalLabel,
  marketSample,
  movers,
  sampleCategory,
  sampleNews,
  sampleSparkline,
  tableRows,
  treemapCaption,
  upDownCounts,
  isStablecoin,
  storyAssetKey,
  storyAssetSelection,
} from './feed-market';
import type { HeatmapToken } from './token-heatmap.types';

const make = (address: string, patch: Partial<HeatmapToken> = {}): HeatmapToken => ({
  address,
  symbol: address,
  name: `Token ${address}`,
  priceUsd: 1,
  volumeUsd: 100,
  priceChangePct: 0,
  marketCapUsd: null,
  liquidityUsd: null,
  ...patch,
});

test('Story assets bind chart and actions by UUID and exact instrument, even with identical displayed tickers', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const primary: StoryAssetLink = { role: 'primary', name: 'Orchard', symbol: 'ORC', type: 'stock',
    assetId: '11111111-1111-4111-8111-111111111111',
    instrument: { provider: 'hyperliquid', market: 'perp', instrumentId: 'xyz:ORC', currency: 'USD', baseUnit: 'ORC' } };
  const related: StoryAssetLink = { role: 'secondary', name: 'Orchard token', symbol: 'ORC', type: 'crypto',
    assetId: '22222222-2222-4222-8222-222222222222',
    instrument: { provider: 'coingecko', market: 'spot', instrumentId: 'orchard-token', currency: 'USD', baseUnit: 'ORC' },
    observedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 1000).toISOString(),
    category: 'reaction', sourceItemId: '33333333-3333-4333-8333-333333333333', reason: 'Verified reaction' };
  const quote: StoryMarket = { symbol: 'coin:orchard-token', displayName: 'Orchard', displaySymbol: 'ORC',
    rank: 1, price: 4, change24hPct: 1, asOf: new Date(now).toISOString() };
  const links = [primary, related];
  const markets: StoryMarket[] = [quote, { ...quote, symbol: 'xyz:ORC', price: 40, rank: 2 }];
  const start = storyAssetSelection(links, markets, undefined, now);
  assert.equal(start.selected?.assetId, primary.assetId);
  assert.equal(start.market?.price, 40);
  assert.deepEqual(start.options.map(option => option.label), ['ORC Perp', 'ORC Spot']);
  const selected = storyAssetSelection(links, markets, storyAssetKey(related), now);
  const context = storyActionContext('entity', 'item', selected.selected, now);
  assert.equal(selected.market?.price, 4);
  assert.equal(context?.link.instrument.instrumentId, 'orchard-token');
  assert.equal(context?.link.assetId, related.assetId);
  assert.equal(context?.selectionKey, selected.selectionKey);
  assert.equal(storyAssetSelection(links, markets, undefined, now, quote.symbol).selectionKey, selected.selectionKey);
  const expired = storyAssetSelection(links, markets, selected.selectionKey, now + 1000);
  assert.deepEqual(expired.current, [primary]);
  assert.equal(expired.selected, undefined);
  assert.equal(expired.market, undefined);
  assert.equal(storyActionContext('entity', 'item', related, now + 1000), undefined);
  assert.equal(storyAssetSelection([related], markets, undefined, now).selected?.role, 'secondary');
  assert.equal(storyAssetSelection([], markets, undefined, now).selected, undefined);
  assert.equal(storyAssetSelection([primary], [quote], undefined, now).market, undefined);
  assert.equal(storyAssetSelection([related], [{ ...quote, price: 0 }], undefined, now).market?.price, null);
  assert.equal(storyAssetSelection([related], [{ ...quote, asOf: new Date(now + 1).toISOString() }], undefined, now).market?.price, null);
  assert.equal(storyAssetSelection([{ ...primary, instrument: related.instrument }], markets, start.selectionKey, now).selected, undefined);
  assert.equal(storyAssetSelection([{ ...related, assetId: primary.assetId }], markets, selected.selectionKey, now).selected, undefined);
  assert.equal(storyActionContext('entity', 'item', { ...primary, instrument: null }, now), undefined);
});

test('movers ranks gainers by price change desc, drops null changes, ties by symbol asc', () => {
  const tokens = [
    make('BBB', { priceChangePct: 2.4, volumeUsd: 300 }),
    make('AAA', { priceChangePct: 2.4, volumeUsd: 500 }),
    make('NULLY', { priceChangePct: null }),
    make('CCC', { priceChangePct: 7.4, volumeUsd: 50 }),
    make('DDD', { priceChangePct: -1, volumeUsd: 900 }),
  ];
  assert.deepEqual(movers(tokens, 'gainers').map((token) => token.symbol), ['CCC', 'AAA', 'BBB']);
  // n is adjustable; the null-change token can never appear.
  assert.deepEqual(movers(tokens, 'gainers', 2).map((token) => token.symbol), ['CCC', 'AAA']);
  assert.equal(movers(tokens, 'gainers', 10).some((token) => token.symbol === 'NULLY'), false);
});

test('movers ranks losers by price change ascending (not negatives-only), nulls excluded', () => {
  const tokens = [
    make('BBB', { priceChangePct: 2.4 }),
    make('AAA', { priceChangePct: 2.4 }),
    make('NULLY', { priceChangePct: null }),
    make('CCC', { priceChangePct: 7.4 }),
    make('DDD', { priceChangePct: -1 }),
  ];
  assert.deepEqual(movers(tokens, 'losers').map((token) => token.symbol), ['DDD', 'AAA', 'BBB']);
});

test('movers ranks volume by volumeUsd desc across every token, ties by symbol asc', () => {
  const tokens = [
    make('BBB', { volumeUsd: 300, priceChangePct: null }),
    make('AAA', { volumeUsd: 500 }),
    make('NULLY', { volumeUsd: 100, priceChangePct: null }),
    make('CCC', { volumeUsd: 50 }),
    make('A9', { volumeUsd: 10 }),
    make('Z9', { volumeUsd: 10 }),
  ];
  assert.deepEqual(movers(tokens, 'volume').map((token) => token.symbol), ['AAA', 'BBB', 'NULLY']);
  assert.deepEqual(movers(tokens, 'volume', 5).slice(3).map((token) => token.symbol), ['CCC', 'A9']);
});

test('movers does not mutate the input order', () => {
  const tokens = [make('BBB', { volumeUsd: 1 }), make('AAA', { volumeUsd: 900 })];
  movers(tokens, 'volume');
  assert.deepEqual(tokens.map((token) => token.symbol), ['BBB', 'AAA']);
});

test('tableRows sorts by volumeUsd desc with symbol asc ties', () => {
  const rows = tableRows([
    make('Z9', { volumeUsd: 100 }),
    make('AAA', { volumeUsd: 500 }),
    make('A9', { volumeUsd: 100 }),
    make('BBB', { volumeUsd: 300 }),
  ]);
  assert.deepEqual(rows.map((token) => token.symbol), ['AAA', 'BBB', 'A9', 'Z9']);
});

test('upDownCounts uses heatmap tone: zero and null are neither', () => {
  const tokens = [
    make('UP1', { priceChangePct: 2.4 }),
    make('UP2', { priceChangePct: 0.01 }),
    make('DOWN1', { priceChangePct: -3.2 }),
    make('FLAT', { priceChangePct: 0 }),
    make('NULLY', { priceChangePct: null }),
  ];
  assert.deepEqual(upDownCounts(tokens), { up: 2, down: 1 });
  assert.deepEqual(upDownCounts([]), { up: 0, down: 0 });
});

test('treemapCaption counts the tokens shown', () => {
  assert.equal(treemapCaption(new Array(16).fill(null).map((_, index) => make(`T${index}`))), '16 tokens · sized by volume');
  assert.equal(treemapCaption([]), '0 tokens · sized by volume');
});

test('formatTokenPrice: 2 decimals at/above 1, 4 decimals below, 2 significant digits tiny', () => {
  assert.equal(formatTokenPrice(182.4), '$182.40');
  assert.equal(formatTokenPrice(2.5), '$2.50');
  assert.equal(formatTokenPrice(1), '$1.00');
  assert.equal(formatTokenPrice(0.7124), '$0.7124');
  assert.equal(formatTokenPrice(0.01), '$0.0100');
  assert.equal(formatTokenPrice(0.9999), '$0.9999');
  assert.equal(formatTokenPrice(0.0000123), '$0.000012');
  assert.equal(formatTokenPrice(0.000022), '$0.000022');
  assert.equal(formatTokenPrice(0.0041), '$0.0041');
  assert.equal(formatTokenPrice(0), '$0.00');
  assert.equal(formatTokenPrice(null), '—');
});

test('changeText arrows by sign, one decimal, bare zero, em dash for null', () => {
  assert.equal(changeText(2.4), '▲ 2.4%');
  assert.equal(changeText(12.34), '▲ 12.3%');
  assert.equal(changeText(-3.2), '▼ 3.2%');
  assert.equal(changeText(0), '0.0%');
  assert.equal(changeText(null), '—');
});

test('market intervals are 24h and 1h with uppercase labels', () => {
  assert.deepEqual([...MARKET_INTERVALS], ['24h', '1h']);
  assert.equal(intervalLabel('24h'), '24H');
  assert.equal(intervalLabel('1h'), '1H');
});

test('market categories are the four mock tabs with uppercase labels', () => {
  assert.deepEqual([...MARKET_CATEGORIES], ['trending', 'crypto', 'stocks', 'memes']);
  assert.equal(MARKET_CATEGORY_LABELS.trending, 'TRENDING');
  assert.equal(MARKET_CATEGORY_LABELS.crypto, 'CRYPTO');
  assert.equal(MARKET_CATEGORY_LABELS.stocks, 'TOKENIZED STOCKS');
  assert.equal(MARKET_CATEGORY_LABELS.memes, 'MEMES');
});

test('sampleCategory is deterministic from the address and never trending', () => {
  const addresses = ['A1', 'B2', 'So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'x9'.repeat(20), 'q7'.repeat(21)];
  for (const address of addresses) {
    const first = sampleCategory({ ...make(address) });
    assert.equal(sampleCategory({ ...make(address) }), first, `same address must repeat for ${address}`);
    assert.notEqual(first, 'trending');
    assert.ok(['crypto', 'stocks', 'memes'].includes(first));
  }
});

test('filterByCategory keeps everything for trending and only the matching sample bucket otherwise', () => {
  const tokens = ['A1', 'B2', 'C3', 'D4', 'E5', 'F6'].map((address) => make(address));
  assert.deepEqual(filterByCategory(tokens, 'trending'), tokens);
  const crypto = filterByCategory(tokens, 'crypto');
  assert.ok(crypto.every((token) => sampleCategory(token) === 'crypto'));
  const all = new Set([
    ...filterByCategory(tokens, 'crypto').map((token) => token.address),
    ...filterByCategory(tokens, 'stocks').map((token) => token.address),
    ...filterByCategory(tokens, 'memes').map((token) => token.address),
  ]);
  assert.deepEqual([...all].sort(), [...tokens.map((token) => token.address)].sort());
  assert.deepEqual(filterByCategory(tokens, 'stocks'), filterByCategory(tokens, 'stocks'));
});

test('sampleSparkline is deterministic, has the requested length, and stays within 0..1', () => {
  const first = sampleSparkline('So11111111111111111111111111111111111111112');
  assert.equal(first.length, 12);
  assert.deepEqual(sampleSparkline('So11111111111111111111111111111111111111112'), first);
  assert.deepEqual(sampleSparkline('So11111111111111111111111111111111111111112', 13).length, 13);
  for (const value of first) {
    assert.ok(value >= 0 && value <= 1, `sparkline value ${value} outside 0..1`);
  }
  // Different addresses disagree, so tokens do not share a curve.
  assert.notDeepEqual(sampleSparkline('A1'), sampleSparkline('B2'));
});

test('sampleNews is generic sample copy with a relative age, deterministic per token', () => {
  const token = make('JUP', { symbol: 'JUP', name: 'Jupiter' });
  const news = sampleNews(token);
  assert.equal(typeof news.title, 'string');
  assert.ok(news.title.includes('Jupiter'));
  assert.ok(/\d+[mh]?$|just now/.test(news.ago) && news.ago.length <= 8);
  assert.deepEqual(sampleNews(token), news);
});

test('marketSample gates on withMock: explicit on is true, explicit off is null', () => {
  assert.equal(marketSample(true), true);
  assert.equal(marketSample(false), null);
});
test('isStablecoin matches the stablecoin list and its jl/wrapped/bridged variants', () => {
  for (const symbol of ['JupUSD', 'syrupUSDC', 'USDC', 'usdt', 'USDG', 'PYUSD', 'USDS', 'jlUSDC', 'JLUSDT', 'wUSDC', 'USDC.e', 'USDT.E', 'FDUSD', 'USDe', 'DAI']) {
    assert.equal(isStablecoin(make(symbol)), true, symbol);
  }
  for (const symbol of ['SOL', 'JUP', 'JupSOL', 'JitoSOL', 'syrupSOL', 'USD1X', 'WIF', 'BUSDX', 'JLP', 'W']) {
    assert.equal(isStablecoin(make(symbol)), false, symbol);
  }
});

test('movers and tableRows leave stablecoins out', () => {
  const tokens = [
    make('USDG', { priceChangePct: 9, volumeUsd: 900 }),
    make('jlUSDC', { priceChangePct: -9, volumeUsd: 800 }),
    make('SOL', { priceChangePct: 2, volumeUsd: 500 }),
    make('BONK', { priceChangePct: -3, volumeUsd: 100 }),
  ];
  assert.deepEqual(movers(tokens, 'gainers').map((t) => t.symbol), ['SOL', 'BONK']);
  assert.deepEqual(movers(tokens, 'losers').map((t) => t.symbol), ['BONK', 'SOL']);
  assert.deepEqual(movers(tokens, 'volume').map((t) => t.symbol), ['SOL', 'BONK']);
  assert.deepEqual(tableRows(tokens).map((t) => t.symbol), ['SOL', 'BONK']);
});
