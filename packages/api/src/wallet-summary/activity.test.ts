import assert from 'node:assert/strict';
import test from 'node:test';
import { createWalletSummaryRoutes } from './routes.js';
import { spotEvents, venueEvent } from './activity.js';
import type { Query } from './source-history.js';
import { native } from './value-history.js';
import type { WalletActivityPage } from '@myboon/shared/wallet-summary';

const wallet = '1'.repeat(32),
  timestamp = Date.parse('2025-01-01T00:20Z') / 1000;
const url = '/activity?source=spot&solana=' + wallet + '&from=2025-01-01T00:00:00Z&to=2025-01-02T00:00:00Z';
const tx = { signature: 'tx', timestamp, error: null, feePayer: wallet, balanceChanges: [] };

test('history fees are exact lamports, with support for the fractional SOL example', () => {
  const cases = [
    [5000, '-5000'],
    ['5000', '-5000'],
    [1, '-1'],
    [0.000005, '-5000'],
    ['0.0000050000', '-5000'],
    [1e-9, '-1'],
    [1.23e-7, '-123'],
    ['0.999999999', '-999999999'],
    [Number.MAX_SAFE_INTEGER, '-9007199254740991'],
    ['18446744073709551615', '-18446744073709551615'],
  ] as const;
  for (const [fee, deltaRaw] of cases) {
    const events = spotEvents({ ...tx, fee }, wallet, false, []);
    assert.equal(events.length, 1, String(fee));
    assert.deepEqual(events[0], {
      id: 'tx:fee',
      tx: 'tx',
      kind: 'fee',
      venue: 'Solana',
      sources: ['Helius'],
      status: 'confirmed',
      at: '2025-01-01T00:20:00.000Z',
      legs: [{ assetKey: 'solana:native:So11111111111111111111111111111111111111112', decimals: 9, deltaRaw }],
    });
  }
});

test('invalid self-paid fees leave native changes intact and report missing evidence', () => {
  const change = { ...tx, balanceChanges: [{ mint: native, amount: -0.050152599, decimals: 9 }] };
  const paid = spotEvents({ ...change, fee: 11224 }, wallet, false, []);
  const [movement, fee] = paid.map((event) => BigInt(event.legs[0].deltaRaw));
  assert.equal(movement, -50152599n);
  assert.equal(fee, -11224n);
  assert.equal(movement + fee, -50163823n);

  for (const invalid of [
    undefined, null, true, [5000], {}, -1, '-1', '+1', '', ' 5000', '5e3', '0.000005\n',
    1.5, '1.01', 1e-10, '0.0000000001', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1,
    '18446744073709551616', '0'.repeat(1000) + '5',
  ]) {
    const gaps: string[] = [];
    assert.deepEqual(spotEvents({ ...change, fee: invalid }, wallet, false, gaps), [paid[0]]);
    assert.deepEqual(gaps, ['Network fee unavailable']);
  }
  for (const fields of [
    { fee: 0 }, { fee: '0' }, { fee: 5000, feePayer: 'other' }, { fee: 5000, feePayer: undefined },
  ]) {
    const gaps: string[] = [];
    assert.deepEqual(spotEvents({ ...change, ...fields }, wallet, false, gaps), [paid[0]]);
    assert.deepEqual(gaps, []);
  }
  for (const fields of [{ error: 'failed' }, { status: 'failed' }, { owner: 'other' }, { signature: '' }])
    assert.deepEqual(spotEvents({ ...change, fee: 5000, ...fields }, wallet, false, []), []);
});

test('reordered history rows keep one fee per signature, separate from a raw transfer', async () => {
  const transfer = {
    signature: 'tx',
    timestamp,
    direction: 'out',
    amountRaw: '123456789123456789',
    decimals: 9,
    mint: native,
    from: wallet,
  };
  const movement = { ...tx, balanceChanges: [{ mint: native, amount: '0.1', decimals: 9 }] };
  const history = [
    { ...tx, fee: 5000 },
    { ...tx, signature: 'later', timestamp: timestamp + 1, fee: 0.000005 },
    { ...tx, fee: '0.000005' },
    { ...movement, signature: 'invalid', fee: 'bad' },
    { ...movement, signature: 'missing' },
  ];
  const calls: string[] = [];
  const app = createWalletSummaryRoutes({
    service: {} as never,
    heliusApiKey: 'stub',
    sourceFetch: async (path, init) => {
      assert.equal(init?.redirect, 'error');
      const { host, pathname } = new URL(String(path));
      assert.equal(host, 'api.helius.xyz');
      const endpoint = pathname.split('/').pop()!;
      calls.push(endpoint);
      return Response.json({
        data: endpoint === 'history' ? history : [transfer],
        pagination: { hasMore: false },
      });
    },
  });
  const read = async () => {
    const res = await app.request(url);
    assert.equal(res.headers.get('Cache-Control'), 'private, no-store');
    const page = (await res.json()) as WalletActivityPage;
    assert.equal(page.coverage, 'partial');
    assert.equal(page.gaps.filter((g) => g === 'Network fee unavailable').length, 1);
    return page.events;
  };
  const events = await read();
  assert.deepEqual(events.map((e) => [e.tx, e.kind, e.legs[0].deltaRaw]), [
    ['later', 'fee', '-5000'],
    ['invalid', 'unknown', '100000000'],
    ['missing', 'unknown', '100000000'],
    ['tx', 'fee', '-5000'],
    ['tx', 'transfer', '-123456789123456789'],
  ]);
  history.reverse();
  assert.deepEqual(await read(), events);
  assert.deepEqual(calls, ['history', 'transfers', 'history', 'transfers']);
  assert.equal(spotEvents({ ...transfer, from: 'wrong' }, wallet, true, []).length, 0);
});

test('conflicting fees are withheld in either order without losing unrelated fees or movements', async () => {
  const paid = { ...tx, fee: 5000, balanceChanges: [{ mint: native, amount: '-0.1', decimals: 9 }] };
  const history = [
    paid,
    { ...paid, fee: 5111 },
    { ...paid, fee: 5111 },
    { ...paid, signature: 'zero' },
    { ...paid, signature: 'zero', fee: 0 },
    { ...paid, signature: 'sponsored', feePayer: 'other' },
    { ...paid, signature: 'sponsored' },
    { ...paid, signature: 'other' },
    { ...paid, signature: 'other', fee: 0.000005 },
  ];
  const app = createWalletSummaryRoutes({
    service: {} as never,
    heliusApiKey: 'stub',
    sourceFetch: async (path) => Response.json({
      data: String(path).includes('/history') ? history : [],
      pagination: { hasMore: false },
    }),
  });
  for (const order of ['forward', 'reverse']) {
    if (order === 'reverse') history.reverse();
    const page = (await (await app.request(url)).json()) as WalletActivityPage;
    assert.deepEqual(page.events.map((e) => [e.id, e.legs[0].deltaRaw]), [
      ['other:fee', '-5000'],
      ['other:net', '-100000000'],
      ['sponsored:net', '-100000000'],
      ['tx:net', '-100000000'],
      ['zero:net', '-100000000'],
    ]);
    assert.equal(page.coverage, 'partial');
    assert.equal(page.gaps.filter((g) => g === 'Network fee unavailable').length, 1);
  }
});

test('same signature fills, venue-only coordinates, LP and owner evidence', () => {
  const phoenix = { source: 'phoenix', wallet } as Query;
  const base = { timestamp, signature: 'shared', trader: 'key' };
  const fill = (fillId: number) => venueEvent(phoenix, { ...base, fillId }, 'key');
  assert.ok(fill(1)?.trade);
  assert.notEqual(fill(1)?.id, fill(2)?.id);
  assert.equal(venueEvent(phoenix, { ...base, fillId: 1 }, 'wrong'), null);
  const cash = venueEvent(
    phoenix,
    { timestamp, eventType: 'deposit', slot: 10, slotIndex: 1, eventIndex: 0 },
    'key',
    true,
  );
  assert.ok(cash?.executionId);
  assert.equal(cash.tx, undefined);
  const lp = { ...base, positionAddress: 'position', instructionIndex: 0, walletAddress: wallet };
  const q = { source: 'meteora', wallet } as Query;
  assert.notEqual(
    venueEvent(q, { ...lp, eventType: 'claim' })?.id,
    venueEvent(q, { ...lp, eventType: 'remove' })?.id,
  );
  assert.equal(
    venueEvent({ ...q, source: 'polymarket' }, { timestamp, type: 'TRADE', proxy_wallet: 'other', id: 123 }),
    null,
  );
});
test('rate limit recovery and cursor isolation', async () => {
  let limited = true;
  const app = createWalletSummaryRoutes({
    service: {} as never,
    sourceFetch: async () =>
      limited
        ? new Response(null, { status: 429 })
        : Response.json({
            data: [
              { history_id: 1, created_at: timestamp * 1000, symbol: 'SOL', event_type: 'fulfill_maker' },
            ],
            has_more: true,
            next_cursor: 'a',
          }),
  });
  const path = url.replace('spot', 'pacifica');
  const read = async () => (await (await app.request(path)).json()) as WalletActivityPage;
  assert.equal((await read()).coverage, 'unavailable');
  limited = false;
  const page = await read();
  assert.ok(page.events[0].trade);
  assert.ok(page.nextCursor);
  assert.equal(
    (await app.request(path.replace(wallet, '2'.repeat(32)) + '&cursor=' + page.nextCursor)).status,
    400,
  );
  assert.equal((await app.request(path + '&cursor=expired')).status, 400);
});
