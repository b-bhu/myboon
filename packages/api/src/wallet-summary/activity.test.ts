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
test('native exact changes survive missing balance changes and repeated fees', async () => {
  const tx = { signature: 'tx', timestamp, error: null, fee: 0.000005, feePayer: wallet, balanceChanges: [] };
  const transfer = {
    signature: 'tx',
    timestamp,
    direction: 'out',
    amountRaw: '123456789123456789',
    decimals: 9,
    mint: native,
    from: wallet,
  };
  const app = createWalletSummaryRoutes({
    service: {} as never,
    heliusApiKey: 'stub',
    sourceFetch: async (path, init) => {
      assert.equal(init?.redirect, 'error');
      assert.equal(new URL(String(path)).host, 'api.helius.xyz');
      return Response.json({
        data: String(path).includes('/history') ? [tx, tx] : [transfer],
        pagination: { hasMore: false },
      });
    },
  });
  const page = (await (await app.request(url)).json()) as WalletActivityPage;
  assert.deepEqual(
    page.events.map((e) => e.legs[0].deltaRaw),
    ['-5000', '-123456789123456789'],
  );
  assert.equal(page.coverage, 'partial');
  assert.equal(spotEvents({ ...transfer, from: 'wrong' }, wallet, true, []).length, 0);
  assert.equal(spotEvents({ ...tx, error: 'failed' }, wallet, false, []).length, 0);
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
