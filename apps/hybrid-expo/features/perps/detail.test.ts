import assert from 'node:assert/strict';
import test from 'node:test';
import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import {
  changes,
  cutoff,
  dayRange,
  nextMarkerPost,
  reportIndex,
  groupReports,
  reports,
  step,
  subject,
  verifyListing,
  visibleRange,
  rememberCatalog,
  selectedCatalog,
} from './detail';
import { price, parseDiscovery } from './discovery/model';
import type { PhoenixMarket } from './phoenix.api';

test('PD01–05 selected identity survives neither replacement nor hidden collisions', () => {
  const row = { symbol: 'BTC-PERP', venueSymbol: 'BTC', marketId: 'phoenix:P' };
  const single = { symbol: row.symbol, venueSymbol: 'BTC', metadata: { marketPubkey: 'P' } } as PhoenixMarket;
  const catalog = (markets: unknown[], age = 0) =>
    parseDiscovery({ markets, catalogAsOfMs: Date.now() - age });
  const verify = (rows: unknown[], key: string | null = 'P', selected?: string) =>
    verifyListing(
      catalog(rows),
      { ...single, metadata: { ...single.metadata, marketPubkey: key } },
      row.symbol,
      selected,
    );
  const other = { ...row, marketId: 'phoenix:Q' };
  assert.equal(verify([row]).id, row.marketId);
  assert.equal(verify([other], 'Q', other.marketId).id, other.marketId);
  for (const bad of [
    [row, other],
    [row, { ...other, venueSymbol: 'B.T.C', symbol: null }],
    [{ ...row, symbol: null }],
    [other],
  ])
    assert.throws(() => verify(bad));
  assert.throws(() => verify([row], null));
  assert.throws(() => verify([other], 'Q', row.marketId));
  assert.throws(() => verifyListing(catalog([row], 301000), single, row.symbol));
  rememberCatalog(catalog([row]));
  assert.ok(selectedCatalog(row.marketId));
  assert.equal(selectedCatalog(), null);
  rememberCatalog(catalog([row], 301000));
  assert.equal(selectedCatalog(row.marketId), null);
  rememberCatalog(null);
});

test('PD03,07,08 derive signed mark changes and preserve small values and FX', () => {
  assert.equal(price(0.00001234, false), '$0.00001234');
  assert.equal(price(151.237, true), '151.237');
  assert.equal(changes(151.237, 150, true)?.amount, '+1.237');
  assert.deepEqual(changes(112, 100, false), { diff: 12, amount: '+$12', percent: '+12.00%' });
  assert.deepEqual(changes(97, 100, false), { diff: -3, amount: '−$3', percent: '−3.00%' });
  assert.equal(changes(100, 100, false)?.percent, '0.00%');
  for (const invalid of [null, 0, NaN, -1, Infinity]) {
    assert.equal(changes(invalid, 100, false), null);
    assert.equal(changes(100, invalid, false), null);
  }
});

test('PD09–11 exactly 288 distinct closed native mark buckets, independent of trade extremes', () => {
  const end = cutoff(Date.UTC(2026, 11, 21, 12, 37, 42));
  assert.equal(end, Date.UTC(2026, 11, 21, 12, 35));
  const rows = Array.from({ length: 288 }, (_, i) => ({
    time: end - (288 - i) * step,
    high: 190,
    low: 40,
    mark: { open: 105, close: 109, high: i === 0 ? 118 : 113, low: i === 45 ? 89 : 98 },
  }));
  const extreme = { ...rows[0], mark: { open: 100, close: 109, high: 999, low: 1 } };
  const full = { high: 118, low: 89 };
  assert.deepEqual(
    dayRange(
      [
        ...rows,
        { ...extreme, time: end },
        { ...extreme, time: end - 289 * step },
        { ...extreme, externalSource: 'binance' },
      ],
      end,
    ),
    full,
  );
  for (const replacement of [
    rows[11],
    { ...rows[12], externalSource: 'other' },
    { ...rows[12], mark: { ...rows[12].mark, close: null } },
    null,
  ]) {
    assert.equal(
      dayRange(
        rows.map((r, i) => (i === 12 ? replacement : r)),
        end,
      ),
      null,
    );
  }
  assert.equal(dayRange(rows, end + step), null);
  assert.deepEqual(dayRange([...rows, { ...extreme, time: end }], end + step), { high: 999, low: 1 });
});

const start = Date.UTC(2026, 11, 17, 10),
  hour = 3600000;
const dates = [
  '09:59:59.999999',
  '10:00:00',
  '10:59:59.999999',
  '11:00:00',
  '11:20:00.123456',
  '11:20:00.123456',
  '12:15:00',
  '13:59:59.999999',
  '14:00:00',
  '13:45:00',
];
const posts = dates.map(
  (t, i) =>
    ({
      id: String(i + 1),
      entitySlug: i === 9 ? 'bitcoin-mining' : 'bitcoin',
      publishedAt: '2026-12-17T' + t + 'Z',
    }) as TimelineUpdate,
);
test('Phoenix reader and markers share only the ten newest reports', async () => {
  const updates = Array.from({ length: 45 }, (_, i) => ({
    ...posts[1],
    id: String(i),
    publishedAt: new Date(start + i * 60000).toISOString(),
  }));
  const items = await reports('bitcoin', start, start + hour, new AbortController().signal, async (q) => {
    assert.equal(q.get('limit'), '10');
    assert.equal(q.get('cursor'), null);
    return { updates, nextCursor: 'older' };
  });
  const { visible, groups, gap } = groupReports(
    items,
    [{ timeMs: start, open: 100, close: 100, high: 100, low: 100 }],
    hour,
  );
  assert.deepEqual(visible.map(({ item }) => item.id), updates.slice(-10).reverse().map((item) => item.id));
  assert.equal(groups.get(start)?.length, 10);
  assert.equal(gap, false);
});

test('PD15–18 exact mapping, half-open UTC ranges, pagination, gaps and microsecond ties', async () => {
  assert.deepEqual(['BTC', 'SOL', 'NVDA', 'NET', 'ANT', 'COIN', 'ETH', 'KBONK', 'USDJPY'].map(subject), [
    'bitcoin',
    'solana',
    'nvidia',
    'cloudflare',
    'anthropic',
    'coinbase',
    'ethereum',
    undefined,
    undefined,
  ]);
  for (const [time, duration, count] of [
    [start, hour, 4],
    [start, step, 3],
    [Date.UTC(2026, 11, 17), 86400000, 1],
    [Date.UTC(2026, 11, 17, 23), hour, 2],
  ]) {
    assert.deepEqual(
      visibleRange(
        {
          startTimeMs: time,
          endTimeMs: time + (count - 1) * duration,
          atLiveEdge: true,
          visibleStartIndex: 0,
          visibleEndIndex: count - 1,
        },
        duration,
      ),
      { from: time, to: time + duration * count },
    );
  }
  const cursors: (string | null)[] = [];
  const items = await reports('bitcoin', start, start + 4 * hour, new AbortController().signal, async (q) => {
    assert.deepEqual(
      [q.get('entitySlug'), q.get('from'), q.get('to')],
      ['bitcoin', '2026-12-17T10:00:00.000Z', '2026-12-17T14:00:00.000Z'],
    );
    cursors.push(q.get('cursor'));
    return {
      updates: [
        [8, 7, 1],
        [7, 5, 6, 10],
        [4, 3, 2, 9],
      ][cursors.length - 1].map((i) => posts[i - 1]),
      nextCursor: [null, 'C1', 'C2', null][cursors.length],
    };
  });
  assert.deepEqual(cursors, [null, 'C1', 'C2']);
  assert.deepEqual(
    items.map((i) => i.id),
    ['8', '7', '6', '5', '4', '3', '2'],
  );
  const bars = [0, 1, 2, 3].map((i) => ({
    timeMs: start + i * hour,
    open: 100,
    high: 100,
    low: 100,
    close: 100,
  }));
  const result = groupReports(items, bars, hour);
  assert.deepEqual(
    [...result.groups.values()].map((group) => group.map((i) => i.id)),
    [['8'], ['7'], ['6', '5', '4'], ['3', '2']],
  );
  const gap = groupReports(
    [posts[6]],
    bars.filter((_, i) => i !== 2),
    hour,
  );
  assert.equal(gap.gap, true);
  assert.equal(gap.visible.length, 0);
});

test('PD23–24 cancel obsolete pages and reject incomplete walks or cursor cycles', async () => {
  for (const cursors of [
    ['a', 'a'],
    ['a', 'b', 'a'],
    ['a', null],
  ]) {
    const controller = new AbortController();
    await assert.rejects(
      reports('bitcoin', start, start + hour, controller.signal, async () => {
        const cursor = cursors.shift();
        if (!cursor) throw Error('page failed');
        return { updates: posts, nextCursor: cursor };
      }),
    );
    assert.equal(cursors.length, 0);
  }
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(
    reports('bitcoin', start, start + hour, controller.signal, async () => {
      calls++;
      controller.abort();
      return { updates: posts, nextCursor: 'late' };
    }),
    /Cancelled/,
  );
  assert.equal(calls, 1);
});

test('PD19–21 selection follows IDs across refresh, regrouping and window changes', () => {
  const bars = [0, 1, 2, 3].map((i) => ({
    timeMs: start + i * hour,
    open: 100,
    high: 110,
    low: 90,
    close: 101,
  }));
  const before = posts.slice(1, 8).reverse();
  const { visible, groups } = groupReports(before, bars, hour);
  assert.equal(reportIndex(visible, '5'), 3);
  const tied = groups.get(start + hour)!;
  assert.equal(nextMarkerPost(tied).id, '6');
  assert.equal(nextMarkerPost(tied, '6').id, '5');
  assert.equal(nextMarkerPost(tied, '5').id, '4');
  const refreshed = [{ ...before[0], id: '11' }, ...before];
  const after = groupReports(refreshed, bars.slice(1), hour);
  assert.equal(reportIndex(after.visible, '5'), 4);
  const clipped = groupReports(refreshed, bars.slice(2), hour);
  assert.equal(clipped.visible[reportIndex(clipped.visible, '5')].item.id, '11');
  const regrouped = groupReports(refreshed, [bars[0]], 4 * hour);
  assert.equal(regrouped.groups.get(start)?.length, 8);
  assert.equal(regrouped.visible[reportIndex(regrouped.visible, '5')].item.id, '5');
});
