import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExecutableBuyQuote, buildExecutableSellQuote } from './orderbookQuote';
import { getMinimumOrderGuardrail, sizeOrder, type SizingBook } from './minimumOrderSize';

test('uses Polymarket share minimum and reports approximate required spend', () => {
  assert.deepEqual(getMinimumOrderGuardrail({
    orderSize: 2 / 0.61,
    minimumOrderSize: 5,
    executionPrice: 0.61,
  }), {
    blocking: true,
    title: 'Below market minimum',
    message: 'This market requires at least 5 shares (about $3.05 at this price).',
  });
});

test('allows an order at the market minimum', () => {
  assert.equal(getMinimumOrderGuardrail({
    orderSize: 5,
    minimumOrderSize: 5,
    executionPrice: 0.61,
  }), null);
});

test('does not invent a fallback when market metadata is unavailable', () => {
  assert.equal(getMinimumOrderGuardrail({
    orderSize: 2,
    minimumOrderSize: null,
    executionPrice: 0.61,
  })?.title, 'Minimum unavailable');
});

function snapshot(changes: Partial<SizingBook> = {}): SizingBook {
  return {
    assetId: 'home', tickSize: 0.01, minOrderSize: 5, stale: false,
    asks: [{ price: 0.28, size: 10 }], bids: [], lastPrice: null, spread: null,
    ...changes,
  };
}

const buy = {
  assetId: 'home', book: snapshot(), feeCap: 0, side: 'BUY', mode: 'market',
  spend: 1.4, availableCash: 10,
} as const;

for (const [price, below, exact, above, next] of [
  [0.28, 1.39, 1.40, 1.41, 5.0357],
  [0.46, 2.29, 2.30, 2.31, 5.0217],
  [0.56, 2.79, 2.80, 2.81, 5.0178],
]) {
  test('exact five shares and adjacent cents at ' + price, () => {
    const book = snapshot({ asks: [{ price, size: 10 }] });
    const quote = buildExecutableBuyQuote(book, exact);
    assert.equal(quote.shares, 5);
    assert.equal(quote.estimatedCost, exact);
    assert.equal(quote.executable, true);
    assert.equal(getMinimumOrderGuardrail({
      orderSize: quote.shares, minimumOrderSize: 5, executionPrice: quote.averagePrice,
    }), null);
    for (const mode of ['market', 'limit'] as const) {
      const ticket = { ...buy, book, mode, price };
      assert.deepEqual(sizeOrder({ ...ticket, spend: below }), {
        ok: false, reason: 'minimum', minimumShares: 5, minimumPrincipal: exact,
      });
      const result = sizeOrder({ ...ticket, spend: exact });
      assert.ok(result.ok);
      assert.equal(result.orderShares, 5);
      assert.equal(result.principal, exact);
      const larger = sizeOrder({ ...ticket, spend: above });
      assert.ok(larger.ok);
      assert.equal(larger.orderShares, mode === 'market' ? next : Math.trunc(next * 100) / 100);
      assert.ok(larger.totalDebit <= above);
    }
  });
}

test('no phantom share, invented minimum, missing identity, stale quote or crossed book', () => {
  const unavailable = { ok: false, reason: 'unavailable' };
  for (const book of [
    null, snapshot({ stale: true }), snapshot({ assetId: 'away' }),
    snapshot({ tickSize: 0.03 }), snapshot({ bids: [{ price: 0.29, size: 10 }] }),
    snapshot({ asks: [{ price: 0.281, size: 10 }] }), snapshot({ asks: [{ price: 0.28, size: NaN }] }),
    ...[null, 0, -1, NaN, Infinity, 5.0000001].map(minOrderSize => snapshot({ minOrderSize })),
  ]) assert.deepEqual(sizeOrder({ ...buy, book }), unavailable);
  assert.deepEqual(sizeOrder({ ...buy, feeCap: null }), unavailable);
  assert.deepEqual(sizeOrder({ ...buy, availableCash: null }), unavailable);
  assert.ok(getMinimumOrderGuardrail({ orderSize: 4.99999999, minimumOrderSize: 5, executionPrice: 0.28 }));
  assert.ok(sizeOrder({ ...buy, spend: 0.28, assetId: 'away', book: snapshot({ assetId: 'away', minOrderSize: 1 }) }).ok);
  assert.equal(sizeOrder({ ...buy, spend: 0.28 }).ok, false);
});

test('protect worst price, separate the estimate, and never consume less than the requested depth', () => {
  const book = snapshot({ asks: [{ price: 0.7, size: 10 }, { price: 0.5, size: 4 }] });
  assert.equal(buildExecutableBuyQuote(book, 3).shares, 5.42);
  assert.deepEqual(sizeOrder({ ...buy, book, spend: 3 }), {
    ok: false, reason: 'minimum', minimumShares: 5, minimumPrincipal: 3.5,
  });
  const result = sizeOrder({ ...buy, book, spend: 3.50 });
  assert.ok(result.ok);
  assert.equal(result.estimatedShares, 6.142857);
  assert.equal(result.orderShares, 5);
  assert.equal(result.price, 0.7);
  const short = snapshot({ asks: [{ price: 0.28, size: 4.99 }] });
  assert.deepEqual(sizeOrder({ ...buy, book: short }), { ok: false, reason: 'depth' });
  assert.equal(buildExecutableBuyQuote(short, 1.40).executable, false);
});

test('verified fees and wallet cap bound the actual principal', () => {
  assert.deepEqual(sizeOrder({ ...buy, availableCash: 1.39 }), { ok: false, reason: 'balance' });
  assert.deepEqual(sizeOrder({ ...buy, feeCap: 0.001 }), {
    ok: false, reason: 'minimum', minimumShares: 5, minimumPrincipal: null,
  });
  const result = sizeOrder({ ...buy, spend: 1.41, availableCash: 1.41, feeCap: 0.006 });
  assert.ok(result.ok);
  assert.equal(result.principal, 1.4);
  assert.equal(result.totalDebit, 1.406);
  assert.equal(result.orderShares, 5);
  assert.deepEqual(sizeOrder({ ...buy, spend: 1.401 }), { ok: false, reason: 'invalid' });
});

test('resting limits require a verified book but no opposing liquidity and respect fractional ticks', () => {
  for (const [tickSize, price, spend, principal] of [[0.005, 0.285, 1.43, 1.42785], [0.0025, 0.2825, 1.42, 1.41815]]) {
    const book = snapshot({ asks: [], tickSize });
    assert.deepEqual(sizeOrder({ ...buy, book, spend }), { ok: false, reason: 'depth' });
    const limit = { ...buy, book, spend, mode: 'limit' as const, price };
    assert.deepEqual(sizeOrder({ ...limit, price: 0.281 }), { ok: false, reason: 'invalid' });
    const result = sizeOrder(limit);
    assert.ok(result.ok);
    assert.equal(result.principal, principal);
    assert.equal(result.orderShares, tickSize === 0.005 ? 5.01 : 5.02);
  }
});

test('free shares, minimum and full depth apply separately to sales', () => {
  const book = snapshot({ asks: [], bids: [{ price: 0.45, size: 5.01 }] });
  const sale = { assetId: 'home', feeCap: 0, side: 'SELL', mode: 'market', book, freeShares: 5.02, shares: 5 } as const;
  assert.deepEqual(sizeOrder({ ...sale, freeShares: 4.99 }), { ok: false, reason: 'balance' });
  assert.deepEqual(sizeOrder({ ...sale, shares: 4.99 }), { ok: false, reason: 'minimum', minimumShares: 5, minimumPrincipal: null });
  assert.deepEqual(sizeOrder({ ...sale, shares: 5.001 }), { ok: false, reason: 'invalid' });
  for (const shares of [5, 5.01]) {
    const result = sizeOrder({ ...sale, shares });
    assert.ok(result.ok);
    assert.equal(result.orderShares, shares);
  }
  assert.deepEqual(sizeOrder({ ...sale, shares: 5.02 }), { ok: false, reason: 'depth' });
  assert.equal(buildExecutableSellQuote(book, 5.02).executable, false);
  assert.ok(sizeOrder({ ...sale, shares: 5.02, mode: 'limit', price: 0.50, book: snapshot({ asks: [] }) }).ok);
});

test('presentation rounding never makes expected shares smaller than the protected order', () => {
  const result = sizeOrder({ ...buy, book: snapshot({ minOrderSize: 5.035 }), spend: 1.41 });
  assert.ok(result.ok);
  assert.equal(result.orderShares, 5.0357);
  assert.equal(result.estimatedShares, 5.035714);
});
