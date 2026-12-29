import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as sdk from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { polymarketView } from '../wallet/app-view/polymarket-view.fixture';
import * as access from './accessReturn';
import * as account from './accountOverview';
import * as model from './catalog/model';
import * as rounds from './catalog/rounds';
import * as quotes from './orderbookQuote';
import { navigationFixture } from './navigationSession.fixture';
import * as operations from './operationGuard';
import * as recovery from './operationRecovery';
import * as life from './orderLifecycle';
import { orderReceipt, type OrderEvidence } from './orderReceipt';
import * as amounts from './orderUnits';
import type { PortfolioData, PortfolioPosition } from './polymarket.api';
import * as nav from './polymarket.navigation';
import * as exposure from './position/exposure';
import * as links from './position/positionLink';
import * as sale from './position/sellReview';
import { reviewSale, saleSize, salePercent, type SaleSnapshot, type SaleInput } from './position/sellReview';
import * as permissions from './tradePermissions';

const owner = { signer: '0x' + '1'.repeat(40), wallet: '0x' + '2'.repeat(40) };
const target = { eventId: '21', rootEventId: '20', marketId: '58', side: 'no' as const,
  conditionId: '0x' + 'a'.repeat(64), assetId: '222', version: 'v2' as const };
const book = {
  assetId: target.assetId, conditionId: target.conditionId, minOrderSize: 2, tickSize: .01, lastPrice: null,
  spread: null, asks: [], bids: [{ price: .4, size: 9 }, { price: .5, size: 5 }],
};
const rates = { builder: .001, maker: .0005, builderCode: 'fixture', rate: .02, exponent: 1, tickSize: .01 };
const snapshot: SaleSnapshot = {
  target, question: 'Total goals', label: 'Under', account: operations.operationKey(owner), checked: 1000,
  cutoff: null, reference: null, terms: '90 minutes', scope: 'v2', venue: 'open', approved: true,
  fees: rates, inventory: { free: 6, locked: 2 }, book,
};
const market: SaleInput = { mode: 'market', shares: '6', cents: '' };
const limit: SaleInput = { mode: 'limit', shares: '6', cents: '45' };
function valid(row = snapshot, input = market, now = 1001) {
  const result = reviewSale(row, input, now);
  if (!result.ok) assert.fail(result.message);
  return result.review;
}

test('presets, typed shares and Max floor to hundredths of free shares without consuming locked or dust balances', () => {
  assert.deepEqual([25, 50, 75, 100].map(p => saleSize(7.019999, p)), ['1.75', '3.5', '5.26', '7.01']);
  assert.deepEqual(['1.75', '3.5', '5.26', '7.01'].map(q => salePercent(7.019999, q)), [25, 50, 75, 100]);
  assert.equal(saleSize(.009999, 100), '0');
  assert.equal(valid().remaining, 2);
  assert.equal(valid({ ...snapshot, inventory: { free: 6, locked: 0 } }).remaining, 0);
  for (const shares of ['0', '1.99', '2.001', '6.01', '6e0', ' 3 ', '-1', 'NaN']) {
    assert.equal(reviewSale(snapshot, { ...market, shares }, 1001).ok, false);
  }
  for (const inventory of [null, { locked: 8, free: 0 }, { locked: 3, free: 5.999999 }]) {
    assert.equal(reviewSale({ ...snapshot, inventory }, market, 1001).ok, false);
  }
});

test('FOK walks only verified bids for the chosen size, with average, worst, impact and fees on consumed levels', () => {
  const full = valid();
  assert.deepEqual(full.order, { side: 'SELL', tokenID: '222', orderType: 'FOK', size: 6, price: .4 });
  assert.equal(full.average, 2.9 / 6);
  assert.equal(full.impact, .5 - 2.9 / 6);
  assert.equal(full.fee, .0327);
  assert.equal(full.net, 2.8673);
  assert.deepEqual([full.maker, full.taker], [6000000n, 2400000n]);
  const half = valid(snapshot, { ...market, shares: saleSize(6, 50) });
  assert.deepEqual([half.order.size, half.order.price, half.net, half.remaining], [3, .5, 1.4835, 5]);
  for (const bad of [null, { ...book, assetId: '111' }, { ...book, conditionId: 'wrong' },
    { ...book, stale: true }, { ...book, minOrderSize: null }, { ...book, tickSize: .1 },
    { ...book, bids: [] }, { ...book, bids: [{ price: .5, size: 5.99 }] }]) {
    assert.equal(reviewSale({ ...snapshot, book: bad }, market, 1001).ok, false);
  }
  assert.equal(reviewSale(snapshot, market, 16000).ok, false);
  assert.equal(reviewSale({ ...snapshot, target: { ...target, roundSlug: 'btc' } }, market, 1001).ok, false);
  for (const venue of ['restricted', 'unknown'] as const) assert.equal(reviewSale({ ...snapshot, venue }, market, 1001).ok, false);
  assert.equal(reviewSale({ ...snapshot, venue: 'close-only' }, market, 1001).ok, true);
});

test('GTC accepts explicit on-tick floors without bids and quotes only crossing bids as immediately matchable', () => {
  const partial = valid(snapshot, limit);
  assert.equal(partial.order.price, .45);
  assert.equal(partial.order.orderType, 'GTC');
  assert.deepEqual([partial.immediately, partial.resting, partial.fee, partial.net], [5, 1, .02773, 2.92227]);
  const resting = valid({ ...snapshot, book: { ...book, bids: [] } }, limit);
  assert.deepEqual([resting.average, resting.resting, resting.fee], [null, 6, .00135]);
  for (const cents of ['', '45.5', '100', '.5', '0', '-1']) {
    assert.equal(reviewSale(snapshot, { ...limit, cents }, 1001).ok, false);
  }
  assert.equal(reviewSale({ ...snapshot, fees: null }, limit, 1001).ok, false);
  assert.equal(reviewSale({ ...snapshot, fees: { ...rates, maker: undefined } }, limit, 1001).ok, false);
});

test('sale-only wallets check ERC-1155 operators for the exact exchange and neg risk adapter, never pUSD', async () => {
  const c = permissions.permissionContracts;
  const seen: string[] = [];
  const read: Parameters<typeof permissions.hasPermission>[2] = async (_, init) => {
    const { params: [{ to, data }] } = JSON.parse(String(init?.body));
    assert.notEqual(to, c.collateralToken);
    const operator = '0x' + data.slice(-40);
    seen.push(operator);
    const result = operator === c.negRiskAdapter.toLowerCase() ? '0' : '1';
    return Response.json({ id: 1, result: '0x' + result.padStart(64, '0') });
  };
  for (const scope of ['v1', 'v2'] as const) {
    assert.deepEqual(await permissions.missingSalePermissions(owner.wallet, scope, read), []);
  }
  const missing = await permissions.missingSalePermissions(owner.wallet, 'v1-neg-risk', read);
  assert.deepEqual(missing.map(g => [g.standard, g.spender]), [['erc1155', c.negRiskAdapter]]);
  assert.deepEqual(seen, [c.standardExchange, c.exchangeV3, c.negRiskExchange, c.negRiskAdapter].map(v => v.toLowerCase()));
});

function api(t: TestContext) {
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
  return require('./polymarket.api') as typeof import('./polymarket.api');
}

function simulated(t: TestContext) {
  const f = navigationFixture();
  const held = {
    conditionId: target.conditionId, assetId: target.assetId, wallet: owner.wallet, status: 'OPEN',
    outcome: 'Under', outcomeIndex: 1, currentSize: '8', eventId: '21',
  };
  const state = {
    held: [held], balance: '8000000', locked: '3', limited: false, approved: true, failed: false, ordersCurrent: true,
    created: [] as Record<string, unknown>[], posts: 0, closedOnly: true, ack: true, book,
    beforeReturn: () => {}, afterPost: async () => {}, atPermission: () => {}, reads: [] as string[],
  };
  const createOrder = (o: Record<string, unknown>, type: 'FOK' | 'GTC') => {
    state.created.push(o);
    state.beforeReturn();
    const shares = Number(o.size ?? o.shares);
    return {
      maker: owner.wallet, signer: owner.wallet, signatureType: sdk.SignatureType.POLY_1271, builder: o.builderCode,
      tokenId: o.assetId, side: o.side, orderType: type, expiration: 0,
      makerAmount: String(shares * 1e6), takerAmount: String(Math.round(shares * Number(o.price ?? o.minPrice) * 1e6)),
    };
  };
  const client = {
    account: { ...owner, walletType: sdk.WalletType.DEPOSIT_WALLET },
    fetchClosedOnlyMode: async () => state.closedOnly,
    async *listPositions({ eventId }: { eventId: string[] }) {
      state.reads.push('position');
      assert.equal(eventId.join(','), target.eventId);
      if (state.failed) throw Error('offline');
      yield { items: [{ ...held, assetId: '111', outcomeIndex: 0, outcome: 'Over' }], hasMore: true };
      yield { items: state.held, hasMore: false, limitReached: state.limited };
    },
    createMarketOrder: (o: Record<string, unknown>) => createOrder(o, 'FOK'),
    createLimitOrder: (o: Record<string, unknown>) => createOrder(o, 'GTC'),
    postOrder: async () => {
      state.posts++;
      await state.afterPost();
      if (!state.ack) throw Error('lost response');
      return { ok: true, orderId: 'sale-1' };
    },
  } as unknown as sdk.SecureClient;
  const kickoff = '2001-01-01T00:00:00Z';
  const fixture = {
    startTime: kickoff, endDate: kickoff, live: true, gameStatus: 'In Progress', active: true,
    closed: false, title: 'Liverpool v Everton', slug: 'live',
  };
  const line = {
    id: target.marketId, active: true, closed: false, acceptingOrders: true, question: snapshot.question,
    slug: 'totals', version: 'v2', conditionId: target.conditionId, outcomes: ['Over', 'Under'],
    positionIds: ['111', '222'], sportsMarketType: 'totals', gameStartTime: kickoff, endDate: kickoff,
  };
  const parent = { ...fixture, id: '20', markets: [] };
  const child = { ...fixture, id: '21', parentEventId: 20, slug: 'live-goals', markets: [line] };
  const direct = { ...line, events: [{ id: '21' }] };
  const venue = sdk.createPublicClient({ fetch: async input => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    if (path === '/events/21') return Response.json(child);
    if (path === '/events/20') return Response.json(parent);
    assert.equal(path, '/markets/keyset');
    return Response.json({ markets: [direct] });
  } });
  const exposureReads = f.load('position/readExposure.ts', {
    '@polymarket/client': sdk, '../accountOverview': account,
    '../catalog/client': { client: venue, protocolVersions: () => ['v1', 'v2'] },
    '../catalog/model': model, '../catalog/rounds': rounds, '../orderbookQuote': quotes, './exposure': exposure,
    '../catalog/reads': {}, '../polymarket.api': {},
  });
  const select = () => exposureReads.verifyMarket({ conditionId: target.conditionId, heldAsset: target.assetId },
    new AbortController().signal);
  const reads = f.load('position/readSale.ts', {
    '@polymarket/client': sdk,
    '@polymarket/client/actions': { fetchBalanceAllowance: async (_: unknown, params: { assetType: string; assetId: string }) => {
      state.reads.push('balance');
      assert.equal(params.assetType, sdk.AssetType.CONDITIONAL_V2);
      assert.equal(params.assetId, target.assetId);
      return { balance: state.balance };
    } },
    '../accessReads': { readDraft: async () => ({
      target, cutoff: null, access: { fresh: true, venue: 'open' }, permissionScope: 'v2', fees: rates,
      rules: { question: snapshot.question, target: null },
    }) },
    '../accessReturn': access, '../accountOverview': account, '../operationGuard': operations,
    '../operationRecovery': recovery, '../orderUnits': amounts, './sellReview': sale,
    '../catalog/reads': { fetchOrderbook: async () => state.book },
    './exposure': exposure,
    '../tradePermissions': { missingSalePermissions: async () => {
      state.atPermission();
      return state.approved ? [] : [{ standard: 'erc1155' }];
    } },
    './readExposure': exposureReads,
    '../polymarket.api': {
      postReviewedOrder: api(t).postReviewedOrder,
      fetchOpenOrders: async () => {
        await Promise.resolve();
        state.reads.push('orders');
        return Object.assign(state.locked === '0' ? [] : [
          { id: 'prior', asset_id: '222', side: 'SELL', original_size: state.locked, size_matched: '1' },
        ], { current: () => state.ordersCurrent });
      },
    },
  });
  const read = () => reads.readSale(client, owner, target, new AbortController().signal) as Promise<SaleSnapshot | null>;
  let raw: string | null = null;
  const disk = { getItem: async () => raw, setItem: async (_: string, value: string) => { raw = value; } };
  const journal = operations.createOperationGuard(disk, () => true);
  const intent = operations.orderIntent(owner, 'sell', target);
  const run = async (input: SaleInput) => {
    const fresh = await read();
    assert.ok(fresh);
    const review = valid(fresh, input, Date.now());
    return journal.start(intent, null, () => true, ctx => reads.submitSale(client, owner, review, input, ctx));
  };
  return { state, run, read, client, f, reads, journal, disk, select, direct, line, parent, child };
}

test('Liverpool live kickoff is not settlement, while exact finals and any genuine deadline block the sale', async t => {
  const h = simulated(t);
  const row = h.state.held[0] as unknown as sdk.Position;
  const selected = await h.select();
  assert.equal(selected.cutoff, null);
  assert.equal(exposure.positionStatus(selected, row, Date.now()), 'Open');
  assert.equal((await h.read())?.cutoff, null);
  const kickoff = h.child.startTime;
  for (const source of [h.parent, h.child, h.line, h.direct]) {
    source.endDate = '2001-01-01T02:00:00Z';
    assert.equal((await h.select()).cutoff, Date.parse(source.endDate));
    await assert.rejects(h.read());
    source.endDate = kickoff;
  }
  for (const source of [h.child, h.parent]) {
    source.gameStatus = 'FT';
    assert.equal(exposure.positionStatus(await h.select(), row, Date.now()), 'Awaiting settlement');
    await assert.rejects(h.read());
    source.gameStatus = 'In Progress';
  }
  h.direct.endDate = '2100-01-02T12:00:00Z';
  h.parent.endDate = '2100-01-01T12:00:00Z';
  assert.equal((await h.read())?.cutoff, Date.parse(h.parent.endDate));
});

test('the guarded SDK sends exactly the free shares chosen, and a resting GTC keeps its unfilled shares locked', async t => {
  for (const [input, expected] of [[{ ...market, shares: '3' }, { shares: 3, minPrice: .5, orderType: 'FOK' }],
    [market, { shares: 6, minPrice: .4, orderType: 'FOK' }], [limit, { size: 6, price: .45, expiration: undefined }]] as const) {
    const h = simulated(t);
    const row = await h.run(input);
    assert.equal(row?.orderId, 'sale-1');
    assert.equal(h.state.posts, 1);
    assert.deepEqual(h.state.created, [{ assetId: '222', builderCode: 'fixture', side: 'SELL', ...expected }]);
    assert.equal(orderReceipt(row!, owner).status, 'submitted');
    if (input.mode !== 'limit') continue;
    const order = { makerAddress: owner.wallet, assetId: '222', side: 'SELL', conditionId: target.conditionId,
      createdAt: '2026-12-01T12:00:00Z', id: 'sale-1', status: 'LIVE', orderType: 'GTC',
      outcome: 'Under', originalSize: '6', sizeMatched: '0', price: '0.45' };
    const evidence: OrderEvidence = { order, trades: [], complete: true };
    const result = orderReceipt(row!, owner, evidence);
    assert.deepEqual([result.status, result.filled, result.reserved], ['resting', 0, 6]);
    assert.equal(orderReceipt(row!, owner, { ...evidence, order: { ...order, sizeMatched: '2' } }).status, 'pending');
    const trade = { ...order, id: 't-1', takerOrderId: order.id, makerOrders: [], traderSide: 'TAKER' as const,
      status: 'CONFIRMED', size: '2', matchedAt: order.createdAt };
    const partial = orderReceipt(row!, owner, { complete: true, trades: [trade], order: { ...order, sizeMatched: '2' } });
    assert.deepEqual([partial.status, partial.filled, partial.reserved], ['partial', 2, 4]);
    const full = orderReceipt(row!, owner, { complete: true, trades: [{ ...trade, size: '6' }],
      order: { ...order, sizeMatched: '6', status: 'MATCHED' } });
    assert.deepEqual([full.status, full.filled, full.net], ['filled', 6, undefined]);
  }
});

test('reservation coverage precedes holdings and remains required through operator review and sizing', async t => {
  const h = simulated(t);
  const quote = await h.read();
  assert.ok(quote);
  assert.equal(h.state.reads[0], 'orders');
  assert.deepEqual(h.state.reads.slice(1).sort(), ['balance', 'position']);
  assert.ok(reviewSale(quote, market, Date.now()).ok);
  h.state.ordersCurrent = false;
  assert.equal(reviewSale(quote, market, Date.now()).ok, false);
  h.state.ordersCurrent = true;
  h.state.atPermission = () => { h.state.ordersCurrent = false; };
  await assert.rejects(h.read());
  assert.equal(h.state.posts, 0);
});

test('the original sale becomes invalid when holdings, permissions, reservations, owner or consumed depth change', async t => {
  for (const variant of ['fill', 'lock', 'operator', 'owner', 'book', 'watermark']) {
    const h = simulated(t);
    h.state.beforeReturn = () => {
      if (variant === 'fill') h.state.balance = '5000000';
      if (variant === 'lock') h.state.locked = '4';
      if (variant === 'watermark') h.state.ordersCurrent = false;
      if (variant === 'operator') h.state.approved = false;
      if (variant === 'owner') Object.assign(h.client.account, { wallet: owner.signer });
      if (variant === 'book') h.state.book = { ...book, bids: [{ price: .4, size: 9 }] };
    };
    assert.equal((await h.run(market))?.state, 'failed', variant);
    assert.equal(h.state.posts, 0);
  }
});

test('an absent or partial SDK position cannot substitute the opposite side or imply exit while balance remains', async t => {
  const h = simulated(t);
  h.state.limited = true;
  await assert.rejects(h.read());
  h.state.limited = false;
  h.state.held = [];
  await assert.rejects(h.read());
  h.state.balance = '0';
  assert.equal(await h.read(), null);
});

async function mounted(t: TestContext, options: { enabled?: boolean; ready?: boolean; fail?: boolean; orders?: boolean } = {}) {
  const h = simulated(t);
  const { f, disk, client, state } = h;
  state.failed = !!options.fail;
  let events!: (event: unknown) => void;
  let dismissals = 0;
  let enables = 0;
  const wallet = {
    client, polygonAddress: owner.signer, tradingAddress: owner.wallet, isLoading: false, isReady: options.ready ?? true,
    canSignLocally: true, enable: async () => { enables++; wallet.isReady = true; },
  };
  const confirmation = f.load('OperationConfirm.tsx', {
    './navigationSession': { isPolymarketPreviewEnabled: () => true },
    './operationGuard': operations, '@react-native-async-storage/async-storage': disk,
    '@/components/ui/HoldToConfirm': 'Hold',
    'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      Pressable: 'Pressable', Text: 'Text', View: 'View', StyleSheet: { create: (s: unknown) => s } },
  }, { process: { env: { EXPO_PUBLIC_POLYMARKET_OPERATIONS: options.enabled === false ? undefined : '1' } } });
  const scopedOrder = { id: 'wanted', side: 'SELL', status: 'LIVE', market: target.conditionId, asset_id: target.assetId,
    order_type: 'GTC', size_matched: '1', original_size: '3', price: '0.4', created_at: 123, outcome: 'Under' };
  const hosts = {
    ...(options.orders ? { '../OrderManager': f.load('OrderManager.tsx', {
      'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
        findNodeHandle: () => null, Pressable: 'Pressable', Text: 'Text', View: 'View', StyleSheet: { create: (s: unknown) => s } },
      '@/components/ui/ActionTray': { ActionTray: 'Tray' }, '@/hooks/usePolymarketWallet': {},
      './catalog/personalActivity': { readActivityEvents: async () => ({}), personalRows: () => ({ rows: [] }) },
      './operationGuard': operations, './OperationConfirm': confirmation, './orderLifecycle': life, './operationRecovery': recovery,
      './orderReceipt': { orderReceipt }, './polymarket.navigation': nav, './usePolymarketUserStream': { usePolymarketUserStream() {} },
      './polymarket.api': { fetchOpenOrders: async (who: unknown) => {
        assert.equal(who, client);
        return [scopedOrder, { ...scopedOrder, id: 'opposite', asset_id: '111', outcome: 'Over' },
          { ...scopedOrder, id: 'other', market: 'other', outcome: 'Other event' }];
      } },
    }) } : {}),
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => wallet },
    '@/hooks/useFocusedAppStateInterval': {
      useFocusedAppStateInterval: (load: () => Promise<void>) => React.useEffect(() => { void load(); }, [load]),
    },
    '../operationRecovery': recovery, './readSale': h.reads,
    '../usePolymarketUserStream': {
      isPolymarketTradeEvent: () => true,
      usePolymarketUserStream(_: unknown, receive: typeof events) { events = receive; },
    },
  };
  const { SellReviewSheet } = f.load('position/SellReviewSheet.tsx', {
    ...hosts, '@/components/ui/StretchSlider': 'Slider', 'react-native-gesture-handler': { GestureHandlerRootView: 'GestureRoot' },
    '../OperationConfirm': confirmation, '../operationGuard': operations,
    '../OrderReceiptSheet': { OrderReceiptSheet: 'Receipt' }, '../TradingConfirmation': { SetupConfirmation: 'Setup' },
    '../accessReturn': access, './sellReview': sale,
  });
  let tree!: ReactTestRenderer;
  const render = () => React.createElement(SellReviewSheet, { wallet: owner.wallet, target, close: () => { dismissals++; } });
  await act(async () => { tree = create(render()); });
  t.after(async () => { await act(() => tree.unmount()); });
  const all = (type: string) => tree.root.findAllByType(type as never);
  const props = (label: string) => tree.root.findByProps({ accessibilityLabel: label }).props;
  const press = (label: string) => act(async () => { await props(label).onPress(); });
  const text = () => all('Text').map(node => [node.props.children].flat().join('')).join('|');
  const hold = () => act(async () => { all('Hold')[0].props.onConfirm(); });
  return {
    ...h, wallet, tree, render, props, all, press, text, hold, hosts, enables: () => enables, dismissals: () => dismissals,
    refresh: () => act(async () => { events({ type: 'order' }); }),
  };
}

test('mounted native sale keeps Max, percentage and typed shares synchronized, with no silent resize on refresh', async t => {
  const h = await mounted(t);
  const shares = () => h.props('Shares to sell');
  const slider = () => h.all('Slider')[0].props;
  assert.equal(shares().value, '6');
  assert.match(h.text(), /Locked by open orders\|2/);
  assert.deepEqual(Array.from(slider().shortcuts, (o: { label: string }) => o.label), ['25%', '50%', '75%', 'Max']);
  await act(() => slider().onChange(50));
  assert.equal(shares().value, '3');
  await act(() => shares().onChangeText('4.5'));
  assert.equal(slider().value, 75);
  await h.press('Limit');
  assert.equal(h.all('Hold').length, 0);
  await act(() => h.props('Minimum price in cents').onChangeText('45'));
  assert.match(h.text(), /Good until canceled/);
  assert.equal(h.all('Hold')[0].props.eligible, true);
  h.state.locked = '5';
  await h.refresh();
  assert.equal(shares().value, '4.5');
  assert.equal(h.props('Minimum price in cents').value, '45');
  assert.match(h.text(), /exceeds free shares/);
  assert.equal(h.all('Hold').length, 0);
  await act(() => slider().onChange(100));
  assert.equal(shares().value, '4');
  await h.hold();
  assert.equal(h.state.posts, 1);
  assert.equal(h.state.created[0].size, 4);
  assert.equal(h.state.created[0].price, .45);
  assert.equal(h.all('Receipt')[0].props.attempt.orderId, 'sale-1');
  assert.equal(h.all('Receipt')[0].props.attempt.target.assetId, '222');
  await act(() => h.all('Receipt')[0].props.close());
  assert.equal(h.dismissals(), 1);
});

test('disabled gates, enablement, read failures, retries and a verified empty holding never submit', async t => {
  const preview = await mounted(t, { enabled: false });
  assert.equal(preview.all('Hold').length, 0);
  assert.match(preview.text(), /Preview only/);
  const h = await mounted(t, { ready: false, fail: true });
  assert.match(h.text(), /Could not verify/);
  h.state.failed = false;
  await h.press('Retry');
  assert.equal(h.all('Hold').length, 0);
  await h.press('Enable trading');
  assert.equal(h.enables(), 1);
  assert.equal(h.all('Hold')[0].props.eligible, true);
  h.state.failed = true;
  await h.refresh();
  assert.match(h.text(), /Previous figures are out of date/);
  assert.equal(h.all('Hold').length, 0);
  h.state.failed = false;
  h.state.held = [];
  h.state.balance = '0';
  await h.press('Retry');
  assert.match(h.text(), /No shares held/);
  await act(() => h.all('Modal')[0].props.onRequestClose());
  assert.equal(h.dismissals(), 1);
  assert.equal(h.state.posts, 0);
});

test('lost acknowledgement stays pending across refresh without a second submission', async t => {
  const h = await mounted(t);
  h.state.ack = false;
  await h.hold();
  await h.refresh();
  assert.equal(h.state.posts, 1);
  assert.match(h.text(), /Pending verification/);
  assert.equal(h.all('Hold').length, 0);
  assert.equal(h.all('Receipt').length, 0);
  await h.press('Check status');
  assert.equal(h.state.posts, 1);
});

for (const action of ['exit', 'dismiss', 'switch'] as const) {
  test('delayed sale receipt remains bound to the same review after ' + action, async t => {
    const h = await mounted(t);
    h.state.locked = '0';
    await h.refresh();
    let release!: () => void;
    h.state.afterPost = () => new Promise<void>(resolve => { release = resolve; });
    await h.hold();
    assert.equal(h.state.posts, 1);
    if (action === 'exit') {
      h.state.held = [];
      h.state.balance = '0';
      await h.refresh();
    } else if (action === 'dismiss') await h.press('Close');
    else {
      h.wallet.tradingAddress = owner.signer;
      await act(() => h.tree.update(h.render()));
    }
    await act(async () => release());
    assert.equal(h.all('Receipt').length, action === 'exit' ? 1 : 0);
    assert.equal((await h.journal.list(owner))[0].orderId, 'sale-1');
  });
}

test('locked sale dismisses the sell modal before opening only this wallet, question and side in Orders', async t => {
  const h = await mounted(t, { orders: true });
  assert.equal(h.all('Modal').length, 1);
  await h.press('View open orders');
  assert.equal(h.all('Modal').length, 0);
  assert.equal(h.all('Hold').length, 0);
  assert.equal(h.all('Tray').length, 1);
  assert.match(h.text(), /Sell Under at 40¢/);
  assert.doesNotMatch(h.text(), /Sell Over|Other event/);
  await act(async () => h.all('Tray')[0].props.onDismiss());
  assert.equal(h.dismissals(), 1);
  assert.equal(h.state.posts, 0);
});

test('expanded sport and generic questions route the exact held side to the same review as Position', async t => {
  const h = await mounted(t, { orders: true });
  const routes: unknown[] = [];
  h.f.router.push = to => routes.push(to);
  const { OwnedPicks } = h.f.load('position/OwnedPicks.tsx', { ...h.hosts, './positionLink': links });
  await act(async () => h.tree.update(React.createElement(OwnedPicks, { targets: [target] })));
  await h.press('Manage Under shares');
  const href = links.ownedPositionHref({ asset: '222', proxyWallet: owner.wallet, conditionId: target.conditionId });
  assert.deepEqual(routes, [href]);
  const selected = await h.select();
  const held = { holding: h.state.held[0], status: 'Open', inventory: snapshot.inventory, linked: [], shares: 8 };
  const { PositionOverview } = h.f.load('position/PositionOverview.tsx', {
    ...h.hosts, '../useDetailBack': { useDetailBack: () => h.f.router.back },
    '../AccessDraftSheet': { useAccessDraft: () => null }, '../polymarket.navigation': nav,
    './positionLink': links, './exposure': exposure,
    './readExposure': { readExposure: async () => ({ selected, position: held, history: [] }) },
  });
  await act(async () => h.tree.update(React.createElement(PositionOverview, { target: links.parsePositionLink(href.params) })));
  for (const inventory of [null, { locked: 8, free: 0 }]) {
    held.inventory = inventory;
    await h.refresh();
    assert.doesNotMatch(h.text(), /Sell shares/);
    await h.press('View open orders');
    assert.match(h.text(), /Sell Under at 40¢/);
    assert.doesNotMatch(h.text(), /Sell Over|Other event/);
    held.inventory = { locked: 0, free: 8 };
    await h.refresh();
    assert.equal(h.all('Tray').length, 1);
    held.inventory = snapshot.inventory;
    await act(async () => h.all('Tray')[0].props.onDismiss());
    assert.equal(h.all('Tray').length, 0);
    assert.match(h.text(), /View open orders/);
  }
  await h.press('Sell shares');
  assert.equal(access.sameTarget(h.all('SellReviewSheet')[0].props.target, target), true);
  assert.equal(h.all('SellReviewSheet')[0].props.wallet, owner.wallet);
});

for (const compact of [true, false]) {
  test((compact ? 'compact' : 'full') + ' Wallet opens the owned asset despite a partial lock and no full-size bid', async t => {
    const h = polymarketView(true, false, true);
    h.data.deposit = owner.wallet;
    h.data.client.account.wallet = owner.wallet;
    h.data.bids = [];
    const position: PortfolioPosition = {
      asset: target.assetId, conditionId: target.conditionId, proxyWallet: owner.wallet, title: snapshot.question,
      outcome: 'Under', outcomeIndex: 1, negativeRisk: false, avgPrice: .4, currentValue: 4, size: 8, curPrice: .5,
      cashPnl: .8, percentPnl: 25, icon: null, slug: 'goals', eventSlug: '', endDate: null,
    };
    h.data.orders = [{ ...h.data.orders[0], side: 'SELL', asset_id: position.asset, original_size: '3', size_matched: '1' }];
    h.data.readPositions = async (): Promise<PortfolioData> => ({
      address: owner.wallet, portfolioValue: 4, positions: [position], openOutcomes: [position],
      redeemablePositions: [], closedPositions: [], activity: [], recentTrades: [], profile: null,
      summary: { openPositions: 1, totalPnl: .8, totalsPartial: false, totalPositionCount: 1,
        collectibleCount: 0, openValue: 4, readyToCollect: 0, cashOutNow: 4 },
    });
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(React.createElement(h.PolymarketAppView, { compact, evm: owner.wallet, solana: 'solana' }));
    });
    t.after(async () => { await act(() => tree.unmount()); });
    const buttons = () => tree.root.findAllByType('Pressable' as never);
    if (compact) {
      const card = buttons().find(btn => btn.findAllByType('Range' as never).length > 0)!;
      await act(() => card.props.onPress());
    }
    const button = buttons().find(btn => /^Manage .*Under/.test(btn.props.accessibilityLabel))!;
    await act(() => button.props.onPress());
    assert.deepEqual(h.markets, [links.ownedPositionHref(position)]);
    assert.deepEqual(h.operations, []);
    assert.equal(tree.root.findAllByType(h.CashOutConfirmModal).length, 0);
  });
}

test('the close-only sale setup reviews one outcome operator and rechecks it without touching the buy path', async t => {
  const h = await mounted(t);
  h.state.approved = false;
  await h.refresh();
  assert.equal(h.all('Hold').length, 0);
  const props = h.all('Setup')[0].props;
  const { SetupConfirmation } = h.f.load('TradingConfirmation.tsx', {
    './accessReads': { readDraft: () => assert.fail('must not read buy collateral') },
    './accessReturn': access, './limitBuy': {}, './marketBuy': {},
    './OperationConfirm': { OperationConfirm: 'Approve' }, './operationGuard': operations,
    './operationRecovery': { ...recovery, approveTrading: async (_c: unknown, _o: unknown, subject: string, _a: unknown,
      allowed: () => Promise<boolean>, selected: unknown) => {
      assert.equal(subject, 'erc1155:token:exchange');
      assert.equal(selected, target);
      return allowed();
    } },
    './tradePermissions': {
      missingBuyPermissions: () => assert.fail('must not request a cash permission'),
      missingSalePermissions: async () => [{ standard: 'erc1155', subject: 'erc1155:token:exchange' }],
    },
    './orderUnits': amounts, './polymarket.api': {},
  });
  let setup!: ReactTestRenderer;
  await act(async () => { setup = create(React.createElement(SetupConfirmation, props)); });
  t.after(async () => { await act(() => setup.unmount()); });
  const approval = setup.root.findByType('Approve' as never).props;
  assert.equal(approval.intent.target, target);
  assert.equal(await approval.dispatch(), true);
  h.state.approved = true;
  assert.equal(await approval.dispatch(), false);
  await h.refresh();
  assert.equal(h.all('Hold')[0].props.eligible, true);
  assert.equal(h.state.posts, 0);
});
