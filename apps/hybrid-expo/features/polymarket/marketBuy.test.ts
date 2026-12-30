import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { feeRateAt, marketBuy, maxCash, recheckMarketBuy, type BuyContext } from './marketBuy';
import { navigationFixture } from './navigationSession.fixture';
import * as depth from './catalog/selectedDepth';
import * as math from './components/orderComposerMath';
import * as minimum from './minimumOrderSize';
import * as pricing from './orderbookQuote';
import * as access from './accessReturn';
import type { Orderbook } from './polymarket.types';

const target = {
  rootEventId: '80', eventId: '81', marketId: '99', version: 'v2' as const,
  assetId: '212', conditionId: '0x' + '4'.repeat(64), side: 'no' as const,
};
const fees = { rate: 0, exponent: 1, builder: 0, builderCode: 'fixture', tickSize: .01 };
const now = Date.UTC(2026, 11, 1);
const context: BuyContext = {
  target, event: 'Liverpool vs Everton', question: 'Match total 2.5', termsKey: 'terms',
  accountKey: 'owner', eligible: true, cash: 3, cutoff: null, checked: now, reference: null, fees, exposure: null,
};
function selection(changes: Partial<Orderbook> = {}): depth.DepthSelection {
  const pair = { assetId: target.assetId, conditionId: target.conditionId };
  return {
    ...pair, expectedPrice: .28,
    book: { ...pair, tickSize: .01, minOrderSize: 5, bids: [], asks: [{ price: .28, size: 10 }],
      lastPrice: null, spread: null, stale: false, ...changes },
  };
}
const multiple = selection({ asks: [{ price: .5, size: 40 }, { price: .28, size: 5 }] });
function failure(result: ReturnType<typeof marketBuy>, reason: RegExp) {
  assert(!result.ok);
  assert.match(result.message, reason);
}

test('size, spend, depth and price increments are checked at the protected asset and price', () => {
  assert.equal(maxCash(1.159999), '1.15');
  assert.equal(maxCash(1.15), '1.15');
  assert.equal(maxCash(.009999), '0');
  assert.equal(maxCash(null), '0');
  const edge = marketBuy(context, selection(), 1.4, now);
  assert(edge.ok);
  assert.equal(edge.review.protectedShares, 5);
  assert.equal(edge.review.estimatedFee, 0);
  assert.equal(edge.review.payout, 5);
  failure(marketBuy(context, selection(), 1.39, now), /Minimum 5/);
  failure(marketBuy(context, selection(), 1.401, now), /two decimals/);
  failure(marketBuy(context, selection(), 3, now), /liquidity/);
  failure(marketBuy(context, multiple, 1.41, now), /Minimum 5/);
  failure(marketBuy(context, selection({ asks: [] }), 1.4, now), /No asks/);
  failure(marketBuy(context, selection({ tickSize: .001 }), 1.4, now), /minimum/);
  failure(marketBuy(context, selection({ stale: true }), 1.4, now), /order book/);
  failure(marketBuy(context, selection({ assetId: '211' }), 1.4, now), /outcome/);
  failure(marketBuy({ ...context, cash: 1.399999 }, selection(), 1.4, now), /available/);
  failure(marketBuy({ ...context, fees: null }, selection(), 1.4, now), /Fees unavailable/);
  failure(marketBuy({ ...context, fees: { ...fees, builder: NaN } }, selection(), 1.4, now), /Fees unavailable/);
});

test('FOK uses principal, full ladder and fee-inclusive maximum spend, even for improved prices', async t => {
  const rates = { ...fees, rate: .05, builder: .002 };
  const fresh = { ...context, fees: rates };
  const result = marketBuy(fresh, multiple, 3, now);
  assert(result.ok);
  const review = result.review;
  assert(Object.isFrozen(review) && Object.isFrozen(review.order) && Object.isFrozen(review.target));
  assert.deepEqual(result.used.map(row => [row.price, row.used]), [[.28, 5], [.5, 2.9]]);
  assert.equal(review.protectedShares, 5.7);
  assert.equal(review.payout, 7.9);
  // 1.40 * (.05*.72 + .002) plus 1.45 * (.05*.50 + .002).
  assert.equal(review.estimatedFee, .09235);
  assert.equal(review.totalCost, 2.94235);
  assert.equal(review.gain, 4.95765);
  assert.equal(review.protectedGain, 2.77305);
  for (let i = 1; i <= 50; i++) {
    const p = i / 100;
    const principal = review.order.amount;
    const cost = principal + (principal / p) * rates.rate * p * (1 - p) + principal * rates.builder;
    assert(cost < review.order.maxSpend, 'SDK must not silently resize the reviewed FOK');
    assert(Math.abs(feeRateAt(rates, p) * principal + principal - cost) < 1e-8);
  }
  const order = recheckMarketBuy(review, fresh, multiple, 3, now + 1)?.order;
  assert(order);
  for (const name of ['@/lib/api', './polymarket.signing', '@react-native-async-storage/async-storage']) {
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
  const { placeBet } = require('./polymarket.api') as typeof import('./polymarket.api');
  const calls: unknown[] = [];
  let current = .5;
  const client = {
    account: { signer: 'signer', wallet: 'wallet' },
    estimateMarketPrice: async () => current,
    placeMarketOrder: async (input: unknown) => {
      calls.push(input);
      return { ok: true, status: 'matched', makingAmount: 2.85, takingAmount: 7.9 };
    },
    waitForOrderFillSettlement: async () => {},
  } as unknown as Parameters<typeof placeBet>[0];
  await placeBet(client, order);
  assert.deepEqual(calls, [{ assetId: '212', side: 'BUY', amount: 2.85, maxSpend: 3, maxPrice: .5,
    orderType: 'FOK', builderCode: 'fixture' }]);
  current = .51;
  assert.equal((await placeBet(client, order)).code, 'PRICE_PROTECTION');
  assert.equal(calls.length, 1);
});

test('net winning profit at the permitted worst fill must exceed zero after venue precision and fees', () => {
  const at = (builder: number, asks = [{ price: .99, size: 10 }]) =>
    marketBuy({ ...context, fees: { ...fees, builder } }, selection({ asks, minOrderSize: 1 }), 1.01, now);
  failure(at(.01011), /No net gain/);
  failure(at(.01010101), /No net gain/);
  const barely = at(.01009);
  assert(barely.ok);
  assert.equal(barely.review.protectedGain, .00001);
  // The first share is cheaper but the protected worst fill still breaks even.
  failure(at(.01010101, [{ price: .5, size: 1 }, { price: .99, size: 10 }]), /No net gain/);
});

test('fast window, account, reference, eligibility, terms and price changes invalidate the exact review', () => {
  const fast = { ...context, target: { ...target, roundSlug: 'btc-updown-5m-1' },
    cutoff: now + 100_000, reference: 50_000 };
  const result = marketBuy(fast, multiple, 3, now);
  assert(result.ok);
  const review = result.review;
  assert.equal(review.expires, now + 15_000);
  assert.equal(recheckMarketBuy(review, { ...fast, checked: now + 14_999 }, multiple, 3, now + 15_000), null);
  assert.equal(recheckMarketBuy(review, fast, multiple, 2.75, now), null);
  assert(recheckMarketBuy(review, fast, multiple, 3, now + 14_999));
  const soon = marketBuy({ ...fast, cutoff: now + 50 }, multiple, 3, now);
  assert(soon.ok);
  assert.equal(soon.review.expires, now + 50);
  failure(marketBuy({ ...fast, reference: null }, multiple, 3, now), /official reference/);
  for (const patch of [
    { accountKey: 'other' }, { reference: 51_000 }, { cash: 2.999 }, { termsKey: 'corrected' },
    { eligible: false }, { fees: { ...fees, rate: .02 } }, { exposure: { conflict: true, cases: null } },
    { target: { ...fast.target, side: 'yes' as const } },
  ]) assert.equal(recheckMarketBuy(review, { ...fast, ...patch }, multiple, 3, now), null);
  assert.equal(recheckMarketBuy(review, fast, selection({ asks: [{ price: .28, size: 5 }, { price: .51, size: 40 }] }), 3, now), null);
  assert.equal(math.reviewComposerBuy(fast, multiple, '3', 'limit', now), null);
  const changed = math.reviewComposerBuy(fast, multiple, '2.75', 'market', now);
  assert(changed?.ok && changed.review.signature !== review.signature);
});

test('actual shared sheet edits Max, invalidates review on reservations and price change, never calls setup or submit', async t => {
  const f = navigationFixture();
  const clock = { Date: class extends Date { static now() { return now; } } };
  const composer = f.load('components/OrderComposerSheet.tsx', {
    '../catalog/selectedDepth': depth, './OrderbookView': { ExecutionPreview: 'ExecutionPreview' },
    'react-native': { Modal: 'Modal', Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
      StyleSheet: { create: (s: unknown) => s } },
    '@/features/polymarket/components/orderComposerMath': math,
    '@/features/polymarket/minimumOrderSize': minimum,
    '@/features/polymarket/formatPolymarketMoney': { truncateUsd: String },
    '@/features/polymarket/usePolymarketQuickAmounts': { usePolymarketQuickAmounts: () => ({ quickAmounts: [1, 3, 5] }) },
  }, clock);
  const state = { cash: 3.009, account: 'owner', book: multiple.book, disabled: false };
  const secure = {};
  let dismissed = false;
  let onOrder!: (event: unknown) => void;
  let calls = 0;
  const { AccessDraftSheet } = f.load('AccessDraftSheet.tsx', {
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({
      client: secure, isReady: true, canSignLocally: true, isLoading: false,
      tradingAddress: '0x22', signer: { descriptor: { address: '0x11' } }, enable: () => { calls++; },
    }) },
    '@/hooks/usePrivyWallet': { usePrivyWallet: () => ({ isReady: true, userId: state.account }) },
    '@/hooks/useFocusedAppStateInterval': {
      useFocusedAppStateInterval(callback: (active: () => boolean) => void, _: unknown, config: { resetKey: object }) {
        const latest = React.useRef(callback);
        latest.current = callback;
        React.useEffect(() => {
          let valid = true;
          latest.current(() => valid);
          return () => { valid = false; };
        }, [config.resetKey]);
      },
    },
    '@/features/wallet/components/ConnectionSheet': { ConnectionSheet: () => null },
    '@/features/wallet/components/useConnectionSheet': { useConnectionSheet: () => ({ visible: false }) },
    './components/OrderComposerSheet': composer, './components/orderComposerMath': math, './accessReturn': access,
    './polymarket.errors': { normalizePolymarketError: () => ({}) },
    './usePolymarketUserStream': {
      usePolymarketUserStream: (_: unknown, handle: typeof onOrder) => { onOrder = handle; },
      isPolymarketTradeEvent: () => false,
    },
    './accessReads': { readDraft: async () => ({
      title: context.event, target, cutoff: now + 200_000,
      access: { venue: 'open', approved: true, fresh: true, availableCash: state.cash },
      fees: state.disabled ? null : { ...fees, rate: .05, builder: .002 },
      exposure: { conflict: true, cases: [{ label: 'Under', net: -1, payout: 0, wins: true }] },
    }) },
    './orderbookQuote': pricing,
    './usePolymarketMarketStream': { usePolymarketMarketStream: () => ({
      books: { [target.assetId]: state.book }, status: 'live', closed: [],
    }) },
  }, clock);
  const element = () => React.createElement(AccessDraftSheet, { close: () => { dismissed = true; },
    request: { target, side: 'no', question: context.question, price: .28, label: 'Under 2.5' } });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(element()); });
  t.after(async () => { await act(() => tree.unmount()); });
  const text = () => JSON.stringify(tree.toJSON());
  const button = (label: string) => tree.root.findByProps({ accessibilityLabel: label }).props;
  const max = 'Set amount to maximum available cash';
  const input = () => tree.root.findByType('AmountInput' as never).props;
  assert.equal(input().precision, 2);
  assert.equal(input().showKeypad, true);
  assert.equal(button('Set amount to 5 dollars').disabled, true);
  await act(async () => button(max).onPress());
  assert.equal(input().value, '3');
  assert.match(text(), /Liverpool vs Everton/);
  assert.match(text(), /Under 2.5/);
  assert.match(text(), /Fill or kill/);
  assert.match(text(), /0.09235/);
  assert.match(text(), /7.9/);
  assert.match(text(), /opposing pick/);
  assert.match(text(), /Combined estimates/);
  assert.match(text(), /3.95765/);
  assert.equal(button('Preview only').disabled, true);
  await act(async () => button('Preview only').onPress());
  state.book = { ...multiple.book!, stale: true };
  await act(async () => tree.update(element()));
  assert.doesNotMatch(text(), /Fill or kill/);
  state.book = multiple.book;
  await act(async () => tree.update(element()));
  assert.match(text(), /Review updated quote/);
  await act(async () => button('Review updated quote').onPress());
  assert.match(text(), /Fill or kill/);
  state.book = selection({ asks: [{ price: .28, size: 5 }, { price: .51, size: 40 }] }).book;
  await act(async () => tree.update(element()));
  assert.match(text(), /Review updated quote/);
  assert.doesNotMatch(text(), /Fill or kill/);
  await act(async () => button('Review updated quote').onPress());
  assert.match(text(), /51¢/);
  state.cash = 1.15;
  await act(async () => onOrder({ type: 'order' }));
  assert.doesNotMatch(text(), /Fill or kill/);
  assert.equal(input().value, '3');
  await act(async () => button(max).onPress());
  assert.equal(input().value, '1.15');
  assert.match(text(), /Minimum 5/);
  state.disabled = true;
  await act(async () => onOrder({ type: 'order' }));
  assert.match(text(), /Fees unavailable/);
  state.account = 'other';
  await act(async () => tree.update(element()));
  assert(dismissed);
  assert.equal(tree.toJSON(), null);
  assert.equal(calls, 0);
});
