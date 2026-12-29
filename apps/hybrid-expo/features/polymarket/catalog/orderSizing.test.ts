import assert from 'node:assert/strict';
import test from 'node:test';
import { sizeOrder } from '../minimumOrderSize';

test('sized orders use SDK dollars for FOK and outcome shares for GTD and GTC', async (t) => {
  // Avoid importing the native wallet and React Native runtime into node.
  for (const name of ['@/lib/api', '../polymarket.signing', '@react-native-async-storage/async-storage']) {
    const id = require.resolve(name);
    const previous = require.cache[id];
    require.cache[id] = { loaded: true, exports: { POLYMARKET_BUILDER_CODE: 'fixture',
      default: { getItem: async () => null } } } as NodeModule;
    t.after(() => {
      if (previous) require.cache[id] = previous;
      else delete require.cache[id];
    });
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { placeBet } = require('../polymarket.api') as typeof import('../polymarket.api');
  const calls: unknown[] = [];
  const record = async (request: unknown) => {
    calls.push(request);
    return { ok: true, status: 'matched', makingAmount: 1.4, takingAmount: 5 };
  };
  const client = {
    account: { signer: 'signer', wallet: 'wallet' },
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
