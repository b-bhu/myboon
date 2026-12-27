import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createPublicClient } from '@polymarket/client';
import { loadPredictions } from '../../home/shortcuts/polymarket-markets';
import { client } from './client';

const endDate = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
const bitcoin = {
  version: 'v2', id: '1', positionIds: ['111', '222'],
  slug: 'bitcoin-above-44k-on-december-16-2026',
  question: 'Will the price of Bitcoin be above $44,000 on December 16?',
  endDate, active: true, closed: false, acceptingOrders: true, liquidityNum: 15000,
  volumeNum: 55000, volume24hr: 12000, outcomes: '["No","Yes"]', outcomePrices: '["0.345","0.66"]',
  clobTokenIds: '["999","888"]',
};
const solana = {
  ...bitcoin, version: 'v1', id: '2', slug: 'solana-above-55-on-december-16-2026',
  question: 'Solana above $55 on December 16?', volume24hr: 15000, clobTokenIds: '["333","444"]',
};
const assetEvent = (asset: string) => ({
  active: true, closed: false, title: asset + ' above ___ on December 16?', id: asset, kind: 'prediction', endDate,
});


function setup(t: TestContext, overrides: {
  search?: (query: string) => unknown[];
  market?: (slug: string) => unknown;
  prices?: Record<string, string>;
} = {}) {
  const reads: string[] = [];
  const sdk = createPublicClient({
    fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : input);
      reads.push(url.pathname);
      if (url.pathname === '/public-search') {
        const query = url.searchParams.get('q')!;
        const events = overrides.search ? overrides.search(query) : {
          'Bitcoin above': [
            { ...assetEvent('Bitcoin'), id: 'soon', endDate: new Date(Date.now() + 60_000).toISOString() },
            { ...assetEvent('Bitcoin'), markets: [
              { ...bitcoin, slug: 'bitcoin-above-1', volume24hr: 19000, outcomePrices: ['0.01', '0.99'] },
              bitcoin,
            ] },
          ],
          'Solana above': [{ ...assetEvent('Solana'), markets: [solana] }],
        }[query] ?? [];
        return Response.json({ events });
      }
      if (url.pathname === '/midpoints') return Response.json(overrides.prices ?? {});
      if (url.pathname.startsWith('/markets/slug/')) {
        return Response.json(overrides.market?.(url.pathname.split('/').pop()!) ?? bitcoin);
      }
      throw new Error('Unexpected ' + url);
    },
  });
  t.mock.method(client, 'search', sdk.search);
  t.mock.method(client, 'fetchMarket', sdk.fetchMarket);
  t.mock.method(client, 'fetchMidpoints', sdk.fetchMidpoints);
  return reads;
}

test('Home uses threshold labels, protocol-specific IDs and a single midpoint batch', async t => {
  const reads = setup(t, { prices: { '222': '0.69', '111': '0.31', '444': '0.55' } });
  const { markets, error } = await loadPredictions([], new AbortController().signal);
  assert.equal(error, undefined);
  assert.deepEqual(reads.sort(), ['/midpoints', '/public-search', '/public-search', '/public-search']);
  assert.deepEqual(markets.map(row => row.id), ['polymarket:' + solana.slug, 'polymarket:' + bitcoin.slug]);
  assert.equal(markets[1].label, 'Bitcoin above $44,000 on December 16?');
  assert.equal(markets[1].volume, bitcoin.volumeNum);
  assert.deepEqual(markets.map(row => [row.yesToken, row.noToken]), [['444', '333'], ['222', '111']]);
  assert.deepEqual(markets.map(row => [row.yes, row.no]), [[0.66, 0.345], [0.69, 0.31]]);
});

test('Home limits restores even with duplicate and expired pins', async t => {
  const saved = Array.from({ length: 100 }, (_, i) => 'polymarket:bitcoin-above-' + i);
  const paths = setup(t, { search: () => [], market: slug => ({ ...bitcoin, slug, endDate: '2001-01-01' }) });
  const result = await loadPredictions([...saved, ...saved], new AbortController().signal);
  const reads = paths.filter(path => path.startsWith('/markets/slug/'));
  assert.equal(reads.length, 6);
  assert.equal(new Set(reads).size, 6);
  assert.deepEqual(result.markets, []);
});

test('Home restores an exact pin despite search failure and rejects expired or mismatched responses', async t => {
  setup(t, { market: slug => slug === 'solana-above-old' ? { ...solana, slug, endDate: '2001-01-01' } : bitcoin });
  t.mock.method(client, 'search', () => { throw Error('Offline'); });
  const saved = 'polymarket:' + bitcoin.slug;
  const { markets, error } = await loadPredictions([saved, 'polymarket:bitcoin-above-other', 'polymarket:solana-above-old'],
    new AbortController().signal);
  assert.deepEqual(markets.map(row => row.id), [saved]);
  assert.match(error!, /Some questions unavailable/);
});

test('Home drops incomplete, illiquid, closed and expired markets', async t => {
  const invalid = [
    { positionIds: [] }, { active: false }, { closed: true }, { acceptingOrders: false }, { liquidityNum: 0 },
    { volumeNum: null }, { endDate: 'invalid' }, { endDate: '2001-01-01' },
    { outcomePrices: '[0.5]' }, { outcomePrices: ['0.1', null] }, { outcomes: ['Up', 'Down'] },
    { outcomePrices: 'not-json' }, { outcomePrices: [0, 1] },
  ];
  setup(t, { search: () => [{ ...assetEvent('Bitcoin'), markets: invalid.map(item => ({ ...bitcoin, ...item })) }] });
  const result = await loadPredictions([], new AbortController().signal);
  assert.deepEqual(result.markets, []);
  assert.match(result.error!, /unavailable/);
});
