import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sizeOrder } from './minimumOrderSize';

const SOURCE = readFileSync(join(__dirname, 'polymarket.api.ts'), 'utf8');
const PLACE_BET = SOURCE.slice(SOURCE.indexOf('export async function placeBet'), SOURCE.indexOf('// --- CLOB Open Orders ---'));
const ORDER_SCREENS = [
  join(__dirname, 'PolymarketMarketDetailScreen.tsx'),
  join(__dirname, 'PolymarketSportDetailScreen.tsx'),
  join(__dirname, '../../app/markets/polymarket/updown.tsx'),
].map((path) => readFileSync(path, 'utf8')).join('\n');

test('SDK market estimate is performed before final market placement', () => {
  const estimate = PLACE_BET.indexOf('client.estimateMarketPrice');
  const placement = PLACE_BET.indexOf('client.placeMarketOrder');
  assert.ok(estimate >= 0 && placement > estimate);
  assert.match(PLACE_BET, /OrderType\.FOK/);
  assert.match(PLACE_BET, /OrderType\.FAK/);
  assert.match(PLACE_BET, /outsideProtection/);
});

test('accepted SDK response amounts drive shares, price, amount, and payout', () => {
  assert.match(PLACE_BET, /response\.makingAmount/);
  assert.match(PLACE_BET, /response\.takingAmount/);
  assert.match(PLACE_BET, /executionPrice = actualShares > 0 \? actualAmount \/ actualShares/);
  assert.match(PLACE_BET, /expectedPayout: actualShares/);
  assert.match(PLACE_BET, /tradeIds: response\.tradeIds/);
});

test('GTC and GTD limit orders stay on the unified SDK path', () => {
  assert.match(PLACE_BET, /client\.placeLimitOrder/);
  assert.match(PLACE_BET, /params\.orderType === 'GTD'/);
  assert.match(PLACE_BET, /expiration: params\.expiration/);
});

test('every order screen passes SecureClient rather than a bare signer', () => {
  assert.doesNotMatch(ORDER_SCREENS, /placeBet\((?:poly\.)?signer\s*,/u);
  assert.match(ORDER_SCREENS, /placeBet\(poly\.client\s*,/u);
});

test('sized orders use SDK dollars for FOK and outcome shares for GTD and GTC', async (t) => {
  // Avoid importing the native wallet and React Native runtime into node.
  for (const name of ['@/lib/api', './polymarket.signing']) {
    const id = require.resolve(name);
    const previous = require.cache[id];
    require.cache[id] = { loaded: true, exports: { POLYMARKET_BUILDER_CODE: 'fixture' } } as NodeModule;
    t.after(() => {
      if (previous) require.cache[id] = previous;
      else delete require.cache[id];
    });
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { placeBet } = require('./polymarket.api') as typeof import('./polymarket.api');
  const calls: unknown[] = [];
  const record = async (request: unknown) => {
    calls.push(request);
    return { ok: true, status: 'matched', makingAmount: 1.4, takingAmount: 5 };
  };
  const client = {
    estimateMarketPrice: async () => 0.28,
    placeMarketOrder: record,
    placeLimitOrder: record,
    waitForOrderFillSettlement: async () => {},
  } as unknown as Parameters<typeof placeBet>[0];
  const base = {
    assetId: 'home', feeCap: 0,
    book: {
      assetId: 'home', minOrderSize: 5, stale: false, tickSize: 0.01, lastPrice: null, spread: null,
      asks: [{ price: 0.28, size: 10 }], bids: [],
    },
  };
  const buy = { ...base, side: 'BUY', spend: 1.4, availableCash: 1.4 } as const;
  const market = sizeOrder({ ...buy, mode: 'market' });
  const withFee = sizeOrder({ ...buy, mode: 'market', spend: 1.41, feeCap: 0.006, availableCash: 1.41 });
  assert.ok(withFee.ok);
  assert.equal(withFee.orderShares, 5);
  const limit = sizeOrder({ ...buy, mode: 'limit', price: 0.28 });
  const sale = sizeOrder({ ...base, side: 'SELL', mode: 'limit', shares: 5, freeShares: 5, price: 0.28 });
  assert.ok(market.ok && limit.ok && sale.ok);
  await placeBet(client, { tokenID: 'home', side: 'BUY', orderType: 'FOK', price: market.price, amount: market.principal });
  await placeBet(client, {
    tokenID: 'home', side: 'BUY', orderType: 'FOK', price: withFee.price,
    amount: withFee.principal, maxSpend: withFee.totalDebit,
  });
  await placeBet(client, { tokenID: 'home', side: 'BUY', orderType: 'GTD', price: limit.price, size: limit.orderShares, expiration: 2_000_000_000 });
  await placeBet(client, { tokenID: 'home', side: 'SELL', orderType: 'GTC', price: sale.price, size: sale.orderShares });
  assert.deepEqual(calls, [
    { assetId: 'home', side: 'BUY', amount: 1.4, maxSpend: 1.4, maxPrice: 0.28, orderType: 'FOK', builderCode: 'fixture' },
    { assetId: 'home', side: 'BUY', amount: 1.4, maxSpend: 1.406, maxPrice: 0.28, orderType: 'FOK', builderCode: 'fixture' },
    { assetId: 'home', side: 'BUY', size: 5, price: 0.28, expiration: 2_000_000_000, builderCode: 'fixture' },
    { assetId: 'home', side: 'SELL', size: 5, price: 0.28, builderCode: 'fixture' },
  ]);
});
