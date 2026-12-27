import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { getBase58Decoder } from '@solana/kit';
import { createPhoenixConfig, createPhoenixUpstream } from '../phoenix/index.js';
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

test('same signature fills, LP and owner evidence', () => {
  const phoenix = { source: 'phoenix', wallet } as Query;
  const base = { timestamp, signature: 'shared', trader: 'key' };
  const fill = (fillId: number) => venueEvent(phoenix, { ...base, fillId }, 'key');
  assert.ok(fill(1)?.trade);
  assert.notEqual(fill(1)?.id, fill(2)?.id);
  assert.equal(venueEvent(phoenix, { ...base, fillId: 1 }, 'wrong'), null);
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

const usdc = { assetIndex: 4294967295, symbol: 'USDC', decimals: 6 };
const sol = { assetIndex: 1, symbol: 'SOL', decimals: 9 };
const deposit = {
  traderPdaIndex: 0, traderSubaccountIndex: 0, slot: 80, slotIndex: 1, eventIndex: 0,
  timestamp: timestamp * 1000, assetIndex: usdc.assetIndex, symbol: 'USDC', category: 'deposit',
  amount: 1234567, balanceAfter: 1234567, excess: 0, valueUsd: null,
};
const signature = getBase58Decoder().decode(Buffer.alloc(64, 5));
const other = getBase58Decoder().decode(Buffer.alloc(32, 13));
const page = (data: unknown[], nextCursor: string | null = null) => ({ data, hasMore: !!nextCursor, nextCursor });
const phoenixPath = url.replace('spot', 'phoenix');
function phoenixRig(t: TestContext) {
  const up = createPhoenixUpstream(createPhoenixConfig({
    apiBase: 'https://api.invalid', rpcUrl: 'https://rpc.invalid', requestTimeoutMs: 1000,
  }));
  const urls: URL[] = [];
  const handlers: Record<string, (u: URL) => unknown> = {
    'trades-history': () => page([]),
    'collateral-history-v2': () => page([deposit]),
    assets: () => ({ assets: [usdc, sol] }),
  };
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const u = new URL(input instanceof Request ? input.url : String(input));
    urls.push(u);
    const data = await handlers[u.pathname.split('/').pop()!](u);
    return data instanceof Response ? data : Response.json(data);
  });
  const app = createWalletSummaryRoutes({ service: {} as never, historyPhoenix: up });
  const read = async (cursor?: string | null, owner = wallet) => {
    const res = await app.request(phoenixPath.replace(wallet, owner) + (cursor ? '&cursor=' + cursor : ''));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Cache-Control'), 'private, no-store');
    return await res.json() as WalletActivityPage;
  };
  return { app, read, urls, handlers };
}

test('Phoenix cash keeps native units, direction and venue-only coordinates separate from fills and fees', async t => {
  const { read, urls, handlers } = phoenixRig(t);
  const withdrawal = { ...deposit, eventIndex: 1, amount: -1, category: 'withdrawal', signature };
  const token = { ...deposit, eventIndex: 2, assetIndex: 1, symbol: 'SOL', amount: 1250000000,
    valueUsd: 150, excess: 100, signature };
  handlers['collateral-history-v2'] = () => page([
    deposit, deposit, withdrawal, token,
    { ...token, timestamp: '2025-01-01T00:21:00.000Z', eventIndex: 3, valueUsd: undefined },
  ]);
  handlers['trades-history'] = () => page([1, 2].map(fillId => ({ fillId, timestamp, signature })));
  const { events, coverage } = await read();
  assert.equal(coverage, 'complete');
  assert.deepEqual(urls.map(String), [
    'https://api.invalid/trader/' + wallet + '/trades-history?pdaIndex=0&limit=100',
    'https://api.invalid/v1/users/' + wallet + '/collateral-history-v2?limit=100',
    'https://api.invalid/v1/collateral/assets',
  ]);
  const cash = events.filter(e => !e.trade);
  assert.equal(events.filter(e => e.trade && e.tx === signature).length, 2);
  assert.deepEqual(cash.map(e => [e.executionId, e.action, e.tx, e.legs]), [
    ['collateral:80:1:3', 'Collateral · deposit', signature, [{ assetKey: 'SOL', deltaRaw: '1250000000', decimals: 9 }]],
    ['collateral:80:1:0', 'Collateral · deposit', undefined, [{ assetKey: 'USDC', deltaRaw: '1234567', decimals: 6 }]],
    ['collateral:80:1:1', 'Collateral · withdrawal', signature, [{ assetKey: 'USDC', deltaRaw: '-1', decimals: 6 }]],
    ['collateral:80:1:2', 'Collateral · deposit', signature, [{ assetKey: 'SOL', deltaRaw: '1250000000', decimals: 9 }]],
  ]);
  assert.equal(cash[1].id, 'phoenix:' + wallet + ':collateral:80:1:0');
  assert.ok(cash.every(e => e.kind === 'unknown' && e.status === 'confirmed' && e.trade === false));
});

test('Phoenix cash withholds unknown scales, survives a failed registry and accepts zero decimals', async t => {
  const { read, handlers } = phoenixRig(t);
  const token = { ...deposit, assetIndex: 1, symbol: 'SOL', eventIndex: 1, amount: Number.MAX_SAFE_INTEGER };
  handlers['collateral-history-v2'] = () => page([deposit, token]);
  for (const assets of [
    [usdc], [usdc, sol, sol], [usdc, { ...sol, symbol: 'USDC' }], [usdc, { ...sol, decimals: 256 }],
    [usdc, { ...sol, decimals: 1.5 }], [usdc, { ...sol, decimals: -1 }],
  ]) {
    handlers.assets = () => ({ assets });
    const result = await read();
    assert.equal(result.coverage, 'partial');
    assert.equal(result.events[0].legs[0].decimals, 6);
    assert.deepEqual(result.events[1].legs, []);
  }
  handlers.assets = () => new Response('private error', { status: 503 });
  const failed = await read();
  assert.equal(failed.coverage, 'partial');
  assert.ok(failed.events.every(e => !e.legs.length));
  assert.ok(!JSON.stringify(failed).includes('private error'));
  handlers.assets = () => ({ assets: [usdc, { ...sol, decimals: 0 }] });
  const ok = await read();
  assert.equal(ok.coverage, 'complete');
  assert.deepEqual(ok.events[1].legs, [{ assetKey: 'SOL', decimals: 0, deltaRaw: '9007199254740991' }]);
});

test('Phoenix cash rejects invalid identities, unsettled records, unsafe units and conflicting repeats', async t => {
  const { read, handlers } = phoenixRig(t);
  const invalid = [
    { owner: other }, { traderPubkey: 'foreign' }, { authority: other }, { status: 'pending' },
    { confirmed: false }, { success: false }, { amount: 0 }, { amount: 0.1 }, { amount: '45' },
    { amount: Number.MAX_SAFE_INTEGER + 1 }, { amount: -1 }, { category: 'withdrawal' },
    { amount: undefined }, { traderPdaIndex: undefined }, { traderSubaccountIndex: undefined },
    { slot: -1 }, { slotIndex: 0.5 }, { eventIndex: undefined }, { slot: Number.MAX_SAFE_INTEGER + 1 },
    { timestamp: 'bad' }, { timestamp: '2025-02-30T00:00:00Z' }, { timestamp: 8640000000000001 },
    { timestamp: '2025-01-02T00:00:00Z' }, { timestamp: '2024-12-31T23:59:59Z' },
  ].map((fields, i) => ({ ...deposit, eventIndex: i + 1, ...fields }));
  const good = { ...deposit, signature: '@'.repeat(88), timestamp: '2025-01-01T00:00:00Z' };
  const repeated = { ...deposit, eventIndex: 50 };
  for (const conflict of [{ amount: 12 }, { amount: -1 }, { signature }, { symbol: 'SOL' }]) {
    const rows = [...invalid, good, repeated, { ...repeated, ...conflict }, repeated];
    handlers['collateral-history-v2'] = () => page(rows);
    for (const order of ['forward', 'reverse']) {
      if (order === 'reverse') rows.reverse();
      const result = await read();
      assert.equal(result.coverage, 'partial');
      assert.deepEqual(result.events.map(e => [e.executionId, e.tx]), [['collateral:80:1:0', undefined]]);
    }
  }
});

test('Phoenix resumes filtered pages independently, binds cursors and stops a stalled provider', async t => {
  const { read, handlers, urls, app } = phoenixRig(t);
  const excluded = [
    { traderPdaIndex: 1 }, { traderSubaccountIndex: 3 }, { category: 'swap' },
    { category: 'transfer' }, { category: 'liquidation' },
  ].map((fields, eventIndex) => ({ ...deposit, ...fields, eventIndex }));
  handlers['collateral-history-v2'] = u => {
    const cursor = u.searchParams.get('nextCursor');
    if (!cursor) return page(excluded, 'first+/=');
    return page([deposit], 'second');
  };
  handlers['trades-history'] = u => u.searchParams.get('cursor') === 'trade' ? page([]) : page([], 'trade');
  const first = await read();
  assert.equal(first.events.length, 0);
  assert.ok(first.nextCursor && !first.nextCursor.includes('first'));
  assert.equal(urls.length, 2);
  const invalid = await app.request(phoenixPath.replace(wallet, other) + '&cursor=' + first.nextCursor);
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json() as { code: string }).code, 'CURSOR_EXPIRED');
  const second = await read(first.nextCursor);
  assert.equal(second.events[0].legs[0].decimals, 6);
  assert.ok(second.nextCursor);
  assert.equal(urls[2].search, '?pdaIndex=0&limit=100&cursor=trade');
  assert.equal(urls[3].search, '?limit=100&nextCursor=first%2B%2F%3D');
  const last = await read(second.nextCursor);
  assert.deepEqual(last.events, second.events);
  assert.equal(last.nextCursor, null);
  assert.equal(last.coverage, 'partial');
  assert.ok(last.gaps.includes('Incomplete provider pagination'));
  assert.equal(urls.filter(u => u.pathname.endsWith('trades-history')).length, 2);
});

test('Phoenix keeps successful reads on failure and isolates concurrent owners', async t => {
  const { read, handlers } = phoenixRig(t);
  handlers['collateral-history-v2'] = () => new Response('untrusted', { status: 429 });
  assert.equal((await read()).coverage, 'unavailable');
  handlers['trades-history'] = () => page([{ timestamp, fillId: 1 }]);
  const partial = await read();
  assert.equal(partial.coverage, 'partial');
  assert.equal(partial.events[0].trade, true);
  let start!: () => void, finish!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const release = new Promise<void>(resolve => { finish = resolve; });
  handlers['collateral-history-v2'] = async u => {
    if (u.pathname.includes(wallet)) {
      start();
      await release;
      return page([{ ...deposit, owner: wallet }]);
    }
    return page([{ ...deposit, owner: other, amount: 9 }]);
  };
  const first = read();
  await started;
  const second = await read(null, other);
  finish();
  assert.equal(second.events.find(e => !e.trade)?.legs[0].deltaRaw, '9');
  assert.equal((await first).events.find(e => !e.trade)?.legs[0].deltaRaw, '1234567');
});

test('Phoenix detects a cash cursor cycle through empty pages without replaying exhausted fills', async t => {
  const { read, handlers, urls } = phoenixRig(t);
  handlers['collateral-history-v2'] = u => page([], u.searchParams.get('nextCursor') === 'a' ? 'b' : 'a');
  let result = await read();
  for (let i = 0; i < 3; i++) {
    assert.ok(result.nextCursor);
    result = await read(result.nextCursor);
  }
  assert.equal(result.nextCursor, null);
  assert.equal(result.coverage, 'partial');
  assert.ok(result.gaps.includes('Incomplete provider pagination'));
  assert.equal(urls.filter(u => u.pathname.endsWith('trades-history')).length, 1);
});

test('Phoenix rejects unsafe symbols without treating the registry as display copy', async t => {
  const { read, handlers } = phoenixRig(t);
  const symbol = 'USDC\n+1 BTC';
  handlers.assets = () => ({ assets: [{ ...usdc, symbol }] });
  handlers['collateral-history-v2'] = () => page([{ ...deposit, symbol }]);
  const result = await read();
  assert.equal(result.coverage, 'partial');
  assert.deepEqual(result.events[0].legs, []);
  assert.ok(!JSON.stringify(result.events[0]).includes('BTC'));
});

test('Phoenix retries the failed registry offset before loading the next collateral page', async t => {
  const { handlers, read, urls } = phoenixRig(t);
  handlers['collateral-history-v2'] = u => u.searchParams.has('nextCursor')
    ? page([{ ...deposit, eventIndex: 1 }])
    : page([deposit], 'older');
  handlers.assets = () => new Response(null, { status: 503 });
  const first = await read();
  assert.equal(first.coverage, 'partial');
  assert.deepEqual(first.events[0].legs, []);
  assert.equal(first.nextCursor, null);
  handlers.assets = () => ({ assets: [usdc] });
  const retry = await read();
  assert.equal(retry.events[0].id, first.events[0].id);
  assert.equal(retry.events[0].legs[0].decimals, 6);
  assert.ok(retry.nextCursor);
  const last = await read(retry.nextCursor);
  assert.equal(last.coverage, 'complete');
  assert.deepEqual(last.gaps, []);
  assert.deepEqual(urls.filter(u => u.pathname.endsWith('history-v2')).map(u => u.search),
    ['?limit=100', '?limit=100', '?limit=100&nextCursor=older']);
});

test('Phoenix retries the same cash offset while independent fills advance', async t => {
  const { handlers, read, urls } = phoenixRig(t);
  handlers['collateral-history-v2'] = u => u.searchParams.has('nextCursor')
    ? page([deposit], 'third')
    : page([], 'second');
  handlers['trades-history'] = u => page([], u.searchParams.has('cursor') ? 'trade-3' : 'trade-2');
  const first = await read();
  assert.ok(first.nextCursor);
  handlers.assets = () => new Response(null, { status: 503 });
  const failed = await read(first.nextCursor);
  assert.ok(failed.nextCursor);
  assert.deepEqual(failed.events[0].legs, []);
  handlers.assets = () => ({ assets: [usdc] });
  handlers['trades-history'] = () => page([]);
  const recovered = await read(failed.nextCursor);
  assert.equal(recovered.events[0].id, failed.events[0].id);
  assert.equal(recovered.events[0].legs[0].decimals, 6);
  assert.deepEqual(recovered.gaps, ['More history available']);
  assert.deepEqual(urls.filter(u => u.pathname.endsWith('history-v2')).map(u => u.searchParams.get('nextCursor')),
    [null, 'second', 'second']);
  assert.deepEqual(urls.filter(u => u.pathname.endsWith('trades-history')).map(u => u.searchParams.get('cursor')),
    [null, 'trade-2', 'trade-3']);
});

test('Phoenix keeps permanent gaps after loading later complete pages', async t => {
  const { handlers, read } = phoenixRig(t);
  handlers['collateral-history-v2'] = u => u.searchParams.has('nextCursor')
    ? page([{ ...deposit, eventIndex: 2 }])
    : page([{ ...deposit, assetIndex: 4 }, { ...deposit, eventIndex: 1, amount: -1 }], 'second');
  const first = await read();
  assert.ok(first.nextCursor);
  assert.deepEqual(first.events[0].legs, []);
  const last = await read(first.nextCursor);
  assert.equal(last.nextCursor, null);
  assert.equal(last.events[0].legs[0].decimals, 6);
  assert.equal(last.coverage, 'partial');
  assert.deepEqual(last.gaps, ['Unverified collateral omitted', 'Collateral units unavailable']);
});

test('Phoenix detects a trade cursor cycle without replaying exhausted cash', async t => {
  const { read, handlers, urls } = phoenixRig(t);
  handlers['trades-history'] = u => page([], u.searchParams.get('cursor') === 'a' ? 'b' : 'a');
  let result = await read();
  for (let i = 0; i < 3; i++) {
    assert.ok(result.nextCursor);
    result = await read(result.nextCursor);
  }
  assert.equal(result.nextCursor, null);
  assert.equal(result.coverage, 'partial');
  assert.deepEqual(result.gaps, ['Incomplete provider pagination']);
  assert.equal(urls.filter(u => u.pathname.endsWith('history-v2')).length, 1);
});
