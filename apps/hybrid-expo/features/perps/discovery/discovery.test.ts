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

test('PH03, PH06–12: fixture A search, alphabetical sorting, numeric ties, thresholds and classes', () => {
  const a = [
    { ...market('BTC', 'Bitcoin', -12, 100000), latestMark: 100 },
    { ...market('kBONK', 'Bonk', 9, 1000000), latestMark: 0.00001234 },
    { ...market('USD/JPY', 'Yen', 0, 0, 'fx'), latestMark: 151.237, openInterestUsd: 0 },
    { ...unknown, displaySymbol: 'NEW', name: 'New' },
  ];
  const list = (markets: unknown[], opts: Partial<Options> = {}) =>
    select(
      parseDiscovery({ ...response, markets }),
      { ...initial, ...opts },
      new Set(a.map((m) => m.marketId)),
      T,
    );
  const names = (opts: Partial<Options> = {}) => list(a, opts).map((m) => m.label);
  assert.equal(price(0.00001234, false), '$0.00001234');
  assert.equal(price(151.237, true), '151.237');
  assert.deepEqual(names(), ['kBONK', 'BTC', 'USD/JPY', 'NEW']);
  assert.deepEqual(names({ tab: 'Saved' }), names());
  assert.deepEqual(names({ tab: 'Movers' }), ['BTC', 'kBONK', 'USD/JPY']);
  assert.deepEqual(names({ tab: 'Movers', filters: { ...defaults, minimum: 100000 } }), ['BTC', 'kBONK']);
  assert.deepEqual(names({ sort: { key: 'market', asc: true } }), ['BTC', 'kBONK', 'NEW', 'USD/JPY']);
  for (const [search, label] of [
    ['b T-c', 'BTC'],
    ['bitCOIN', 'BTC'],
    ['K.b onK', 'kBONK'],
    ['usd jpy', 'USD/JPY'],
    ['USD/JPY', 'USD/JPY'],
    ['yen', 'USD/JPY'],
  ])
    assert.deepEqual(names({ search }), [label]);
  for (const minimum of [10000, 100000, 1000000]) {
    const amounts = [0, null, minimum - 1, minimum, minimum + 1].map((n, i) => market('M' + i, 'Coin', 0, n));
    assert.deepEqual(
      list(amounts, { filters: { ...defaults, minimum } }).map((m) => m.volume),
      [minimum + 1, minimum],
    );
  }
  const extra = [...a, market('AAPL', 'Apple', 1, 1, 'stocks'), market('GOLD', 'Gold', 2, 2, 'commodities')];
  for (const asset of ['crypto', 'fx', 'stocks', 'commodities', 'all'] as const)
    assert.equal(
      list(extra, { filters: { ...defaults, asset } }).length,
      asset === 'all' ? 6 : asset === 'crypto' ? 2 : 1,
    );
  const numeric = [10, 2, 100, 10.00001, 10, null].map((n, i) => ({
    ...market('M' + i, 'Coin', n, n),
    latestMark: n,
    openInterestUsd: n,
  }));
  for (const key of ['change', 'volume', 'oi', 'price'] as const)
    for (const asc of [true, false]) {
      const opts = { sort: { key, asc } };
      const expected = asc ? [1, 0, 4, 3, 2, 5] : [2, 3, 0, 4, 1, 5];
      for (const input of [numeric, [...numeric].reverse()])
        assert.deepEqual(
          list(input, opts).map((r) => r.label),
          expected.map((i) => 'M' + i),
        );
    }
});

test('PH11, PH13–15: B windows, signed changes, saved intersection and independent gaps', () => {
  const marks = Array.from(
    { length: 25 },
    (_, i) => ({ 0: 100, 12: 80, 18: 110, 24: 88, 5: 115, 15: 125, 21: 135 })[i] ?? 95,
  );
  const m = (changePct: number, volumeUsd: number) => ({ coverage: 'complete', changePct, volumeUsd });
  const b = {
    ...btc,
    markSeries: marks,
    windows: { '6h': m(-20, 9000), '12h': m(10, 10000), '24h': m(-12, 100000) },
  };
  const other = { ...bonk, windows: { '6h': m(5, 50000), '12h': m(5, 50000), '24h': m(5, 50000) } };
  const data = parseDiscovery({ ...response, markets: [b, other] });
  for (const window of ['6h', '12h', '24h'] as const) {
    const read = (o: Partial<Options>) =>
      select(data, { ...initial, window, ...o }, new Set([b.marketId, other.marketId]), T + 42000);
    for (const tab of ['Markets', 'Saved', 'Movers'] as const) {
      const first = read({ tab })[0];
      assert.equal(first.label, tab === 'Movers' || window === '24h' ? 'BTC' : 'kBONK');
    }
    const r = read({ tab: 'Movers' })[0];
    assert.deepEqual([r.price, r.oi, r.points.at(-1)], [112, 5600, 88]);
    assert.deepEqual(r.points, marks.slice({ '6h': 18, '12h': 12, '24h': 0 }[window]));
    assert.equal(
      read({ tab: 'Saved', search: 'Bitcoin', filters: { asset: 'crypto', direction: 'Gainers', minimum: 10000 } })
        .length,
      window === '12h' ? 1 : 0,
    );
  }
  const partial = parseDiscovery({
    ...response,
    markets: [market('A', 'a', 1, null), market('B', 'b', null, 10)],
  });
  assert.equal(select(partial, { ...initial, tab: 'Movers' }, saved, T)[0].label, 'A');
  assert.equal(select(partial, { ...initial, filters: { ...defaults, minimum: 10 } }, saved, T)[0].label, 'B');
});

test('PH18–21: staggered clocks, source age limits and failed foreground refresh', () => {
  const now = T + 300001;
  const data = parseDiscovery({ ...response, markets: [{ ...btc, statsAsOfMs: now }], catalogAsOfMs: now });
  for (const window of ['6h', '12h', '24h'] as const) {
    const selected = select(data, { ...initial, window }, saved, now);
    assert.deepEqual(
      [selected[0].change, selected[0].volume, selected[0].price, selected[0].points.length],
      [null, null, 112, 0],
    );
    for (const filters of [
      { ...defaults, minimum: 1 },
      { ...defaults, direction: 'Gainers' as const },
    ])
      assert.equal(select(data, { ...initial, window, filters }, saved, now).length, 0);
  }
  assert.equal(freshness(s, T + 300000).stale, false);
  assert.equal(freshness(s, T + 300001).stale, true);
  assert.equal(freshness(s, T + 1800000).available, true);
  assert.equal(freshness(s, T + 1800001).available, false);
});

test('PH05, PH21–23: return invalidates older listing replies, suspended reads never renew clocks', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: T });
  const trace: { at: number; ok: (payload: unknown) => void; fail: () => void }[] = [];
  let state!: State;
  const client = session(
    () => new Promise((ok, fail) => trace.push({ at: Date.now() - T, ok, fail })),
    (s) => (state = s),
  );
  client.setActive(true);
  trace[0].ok(response);
  await Promise.resolve();
  t.mock.timers.tick(20000);
  void client.refresh(true);
  assert.equal(trace.length, 2);
  client.setActive(false);
  t.mock.timers.tick(280001);
  client.setActive(true);
  assert.equal(select(state.data, { ...initial, tab: 'Movers' }, saved, state.now).length, 0);
  assert.equal(freshness(state.data, state.now).stale, true);
  const replacement = { ...btc, marketId: 'phoenix:NEW_KEY', latestMark: 123, statsAsOfMs: Date.now() };
  trace[2].ok({ ...response, catalogAsOfMs: Date.now(), comparisonAsOfMs: T + 300000, markets: [replacement] });
  await Promise.resolve();
  trace[1].ok(response);
  await Promise.resolve();
  assert.equal(select(state.data, initial, saved, state.now)[0].price, 123);
  assert.equal(select(state.data, { ...initial, tab: 'Saved' }, saved, state.now).length, 0);
  void client.refresh(true);
  client.setActive(false);
  t.mock.timers.tick(1800001);
  client.setActive(true);
  assert.equal(freshness(state.data, state.now).available, false);
  trace[4].ok({ ...response, catalogAsOfMs: Date.now() });
  await Promise.resolve();
  trace[3].fail();
  await Promise.resolve();
  assert.equal(state.failed, false);
  assert.equal(state.pulling, false);
  assert.equal(state.data?.markets.length, 4);
  assert.deepEqual(
    trace.map((r) => r.at),
    [0, 20000, 300001, 300001, 2100002],
  );
  client.setActive(false);
});
