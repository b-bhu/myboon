import test from 'node:test';
import assert from 'node:assert/strict';
import {
  freshness,
  parseDiscovery,
  select,
  nextSort,
  price,
  delta,
  spark,
  initial,
  defaults,
  summary,
  type Options,
} from './model';
import { session, favorites, savedKey, type State } from './session';

const T = Date.UTC(2026, 11, 21, 12, 37);
function market(
  displaySymbol: string,
  name: string,
  changePct: number | null,
  volumeUsd: number | null,
  assetClass = 'crypto',
) {
  const symbol = displaySymbol.replace('/', '').toUpperCase();
  const metric = { coverage: 'complete', changePct, volumeUsd };
  return {
    marketId: 'phoenix:' + symbol,
    displaySymbol,
    venueSymbol: displaySymbol,
    symbol: symbol + '-PERP',
    name,
    assetClass,
    iconPath: null,
    maxLeverage: 40,
    statsAsOfMs: T,
    statsFreshness: 'fresh',
    latestMark: 112,
    openInterestUsd: 5600,
    markSeries: Array.from({ length: 25 }, (_, i) => i + 1),
    windows: {
      '6h': {
        ...metric,
        volumeUsd: volumeUsd === null ? null : volumeUsd / 2,
        changePct: changePct === null ? null : -changePct,
      },
      '12h': metric,
      '24h': metric,
    },
  };
}
const btc = market('BTC', 'Bitcoin', 9, 1000000),
  fx = market('USD/JPY', 'Yen', -12, 100000, 'fx');
const unknown = {
  ...market('XYZ', 'New', null, null, 'unknown'),
  statsAsOfMs: null,
  statsFreshness: 'missing',
  latestMark: null,
  markSeries: Array(25).fill(null),
};
const bonk = { ...market('kBONK', 'Bonk', 0, 0), openInterestUsd: 0 };
const response = {
  catalogAsOfMs: T,
  catalogFreshness: 'fresh',
  comparisonAsOfMs: T,
  seriesStepMs: 3600000,
  markets: [unknown, btc, fx, bonk],
};
const s = parseDiscovery(response);
const saved = new Set([fx.marketId, btc.marketId]);
const rows = (o: Partial<Options> = {}, now = T) => select(s, { ...initial, ...o }, saved, now);
const labels = (o: Partial<Options> = {}) => rows(o).map((m) => m.label);

test('market, movers, saved, filters, search and header sorts operate on the same public payload', () => {
  assert.deepEqual(labels(), ['BTC', 'USD/JPY', 'kBONK', 'XYZ']);
  assert.deepEqual(labels({ tab: 'Saved' }), ['BTC', 'USD/JPY']);
  assert.deepEqual(
    rows({ tab: 'Movers' }).map((r) => r.change),
    [-12, 9, 0],
  );
  const sort = nextSort({ ...initial, tab: 'Movers' }, 'change');
  assert.deepEqual(labels({ tab: 'Movers', sort }), ['kBONK', 'BTC', 'USD/JPY']);
  assert.deepEqual(labels({ sort: nextSort(initial, 'volume') }), ['kBONK', 'USD/JPY', 'BTC', 'XYZ']);
  assert.deepEqual(labels({ sort: { key: 'oi', asc: true } }), ['kBONK', 'BTC', 'USD/JPY', 'XYZ']);
  assert.deepEqual(labels({ filters: { ...defaults, direction: 'Gainers' } }), ['BTC']);
  assert.deepEqual(labels({ filters: { ...defaults, direction: 'Losers' } }), ['USD/JPY']);
  const filters = { asset: 'fx', direction: 'Losers', minimum: 100000 } as const;
  assert.equal(summary(filters).length, 3);
  assert.deepEqual(labels({ filters, tab: 'Saved', search: 'usd j.p-y' }), ['USD/JPY']);
  assert.deepEqual(labels({ window: '6h', filters }), []);
  assert.deepEqual(labels({ search: 'bIt coin' }), ['BTC']);
  assert.deepEqual(labels({ search: 'btc' }), ['BTC']);
  assert.deepEqual(labels({ search: 'K-Bonk' }), ['kBONK']);
  assert.equal(rows()[2].volume, 0);
  assert.equal(rows()[3].price, null);
  assert.equal(rows()[1].route, 'USDJPY-PERP');
  const replaced = parseDiscovery({ ...response, markets: [{ ...btc, marketId: 'replacement' }] });
  assert.equal(select(replaced, { ...initial, tab: 'Saved' }, saved, T).length, 0);
  const dup = parseDiscovery({
    ...response,
    markets: [btc, { ...btc, marketId: 'other' }, { ...fx, symbol: null }],
  });
  assert.ok(dup.markets.every((m) => m.route === null));
  assert.throws(() => parseDiscovery({ markets: [] }));
});

test('each window ends at T, spark gaps break strokes, zero and FX quotes preserve units', () => {
  for (const window of ['6h', '12h', '24h'] as const) {
    const r = rows({ window })[0];
    assert.deepEqual([r.price, r.oi, r.points.length, r.points.at(-1)], [112, 5600, parseInt(window) + 1, 25]);
  }
  assert.equal(spark([1, 1, null, 2, 2]), 'M0 17 L24 17  M72 2 L96 2');
  assert.equal(spark([3, 3]), 'M0 9 L96 9');
  assert.equal(spark([null, null]).trim(), '');
  assert.equal(price(161.581, false), '$161.581');
  assert.equal(price(161.581, true), '161.581');
  assert.equal(price(0.001875, false), '$0.001875');
  assert.deepEqual([delta(0), delta(-12), delta(9), delta(null)], ['0.00%', '-12.00%', '+9.00%', '—']);
  const partial = parseDiscovery({ ...response, markets: [{ ...btc, windows: {}, markSeries: [] }] });
  assert.equal(select(partial, initial, saved, T)[0].change, null);
});

test('freshness expires independently even when no request succeeds', () => {
  assert.equal(rows({}, T + 30000)[0].stale, false);
  assert.equal(rows({}, T + 30001)[0].stale, true);
  assert.equal(rows({}, T + 120000)[0].oi, 5600);
  assert.equal(rows({}, T + 120001)[0].price, null);
  assert.ok(rows({ tab: 'Movers' }, T + 300000).length);
  assert.equal(rows({ tab: 'Movers' }, T + 300001).length, 0);
  assert.equal(rows({}, T + 300001)[0].volume, null);
  assert.equal(rows({}, T + 300001)[0].points.length, 0);
  assert.ok(freshness(s, T + 300001).stale);
  assert.equal(rows({}, T + 1800001).length, 0);
});

test('cold, focused refresh, pull, coalescing, old requests and background expiry', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: T });
  const calls: { signal: AbortSignal; resolve: (v: unknown) => void; reject: () => void }[] = [];
  let latest!: State;
  const client = session(
    (signal) => new Promise((resolve, reject) => calls.push({ signal, resolve, reject })),
    (next) => (latest = next),
  );
  client.setActive(true);
  void client.refresh(true);
  assert.equal(calls.length, 1);
  calls[0].resolve({ ...response, comparisonAsOfMs: null });
  await Promise.resolve();
  assert.equal(latest.data?.comparison, null);
  t.mock.timers.tick(5000);
  assert.equal(calls.length, 2);
  client.setActive(false);
  assert.ok(calls[1].signal.aborted);
  t.mock.timers.tick(5000);
  assert.equal(calls.length, 2);
  client.setActive(true);
  calls[2].resolve(response);
  await Promise.resolve();
  calls[1].resolve({ ...response, comparisonAsOfMs: null });
  await Promise.resolve();
  assert.equal(latest.data?.comparison, T);
  void client.refresh(true);
  assert.equal(latest.pulling, true);
  calls[3].reject();
  await Promise.resolve();
  assert.equal(latest.failed, true);
  assert.equal(latest.pulling, false);
  t.mock.timers.tick(20001);
  assert.ok(select(latest.data, initial, saved, latest.now)[0].stale);
  client.setActive(false);
  t.mock.timers.tick(300000);
  client.setActive(true);
  assert.equal(select(latest.data, { ...initial, tab: 'Movers' }, saved, latest.now).length, 0);
  client.setActive(false);
});

test('stars persist by listing on a device across restart', async () => {
  const map = new Map<string, string>();
  const store = {
    getItem: async (k: string) => map.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      map.set(k, v);
    },
  };
  await favorites(store).save(saved);
  assert.ok(map.has(savedKey));
  assert.deepEqual(await favorites(store).load(), saved);
  map.set(savedKey, 'broken');
  assert.equal((await favorites(store).load()).size, 0);
});
