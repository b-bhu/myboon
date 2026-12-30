import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { OrderResponseErrorCode, SignatureType, WalletType, type SecureClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as access from './accessReturn';
import * as model from './catalog/model';
import { navigationFixture } from './navigationSession.fixture';
import * as operations from './operationGuard';
import * as recovery from './operationRecovery';
import * as receipts from './orderReceipt';
import { orderReceipt, type OrderEvidence } from './orderReceipt';
import * as navigation from './polymarket.navigation';
import * as positions from './position/positionLink';

const owner = { signer: '0x' + '1'.repeat(40), wallet: '0x' + '2'.repeat(40) };
const target = { eventId: '21', rootEventId: '20', marketId: '58', side: 'no' as const,
  conditionId: '0x' + 'a'.repeat(64), assetId: '222', version: 'v2' as const };
const when = '2026-08-24T15:00:00Z';
const buy = operations.orderIntent(owner, 'buy', target);
const attempt: operations.OperationAttempt = {
  kind: 'buy', target, subject: buy.subject, id: 'stage-1', createdAt: Date.parse(when),
  state: 'accepted', orderId: 'original', orderType: 'GTD',
};
const side = { makerAddress: owner.wallet, assetId: target.assetId, side: 'BUY' };
const order: NonNullable<OrderEvidence['order']> = {
  ...side, conditionId: target.conditionId, id: 'original', status: 'LIVE', orderType: 'GTD',
  outcome: 'Under', originalSize: '10', sizeMatched: '0', price: '0.55', createdAt: when,
  expiresAt: '2026-08-25T00:00:00Z',
};
const taker: OrderEvidence['trades'][number] = {
  ...side, conditionId: target.conditionId, id: 't-1', traderSide: 'TAKER', takerOrderId: 'original',
  status: 'CONFIRMED', price: '0.40', size: '3', matchedAt: when, makerOrders: [],
};
const maker: typeof taker = {
  ...taker, id: 't-2', traderSide: 'MAKER', takerOrderId: 'other', assetId: '111',
  price: '0.45', size: '96', makerAddress: 'different', status: 'TRADE_STATUS_CONFIRMED',
  makerOrders: [
    { ...side, orderId: 'later', price: '0.55', matchedAmount: '94' },
    { ...side, orderId: 'original', price: '0.55', matchedAmount: '2' },
  ],
};
function snapshot(patch: Partial<typeof order> = {}, trades: typeof taker[] = []): OrderEvidence {
  return { order: { ...order, ...patch }, trades, complete: true };
}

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

test('an acknowledgement is submitted only, missing evidence stays pending, resting is not filled', () => {
  const ack = orderReceipt(attempt, owner);
  assert.equal(ack.status, 'submitted');
  assert.equal(ack.filled, undefined);
  assert.equal(orderReceipt({ ...attempt, orderId: undefined }, owner).status, 'pending');
  assert.equal(orderReceipt(attempt, owner, { ...snapshot(), order: null }).status, 'pending');
  const resting = orderReceipt(attempt, owner, snapshot());
  assert.equal(resting.status, 'resting');
  assert.equal(resting.filled, 0);
  assert.equal(resting.unfilled, 10);
  assert.equal(resting.reserved, 5.5);
  assert.equal(resting.released, undefined);
  assert.equal(resting.expiresAt, Date.parse(order.expiresAt!));
  assert.equal(resting.gross, undefined);
  assert.equal(orderReceipt(attempt, owner, snapshot({ status: 'EXPIRED' })).status, 'expired');
  assert.equal(orderReceipt(attempt, owner, snapshot({ status: 'CANCELLED' })).status, 'canceled');
  assert.equal(orderReceipt(attempt, owner, snapshot({ status: 'INVALID' })).status, 'rejected');
});

test('all pages attribute maker and taker fills once, including a different outer leg and later trades', async t => {
  const { fetchOrderEvidence } = api(t);
  const rows = { ...attempt, tradeIds: [taker.id, maker.id] };
  let fetched = 0;
  const client = {
    account: owner,
    fetchOrder: async (args: unknown) => {
      assert.deepEqual(args, { orderId: 'original' });
      return { ...order, sizeMatched: '5' };
    },
    async *listAccountTrades(query: unknown) {
      assert.deepEqual(query, { market: target.conditionId });
      fetched++;
      yield { items: [{ ...taker, id: 'other', takerOrderId: 'later' }], hasMore: true };
      fetched++;
      yield { items: [{ ...taker, status: 'MATCHED' }, taker], hasMore: true };
      fetched++;
      yield { items: [taker, maker, maker], hasMore: false };
    },
  } as unknown as SecureClient;
  const evidence = await fetchOrderEvidence(client, owner, rows);
  assert.equal(fetched, 3);
  assert.equal(evidence.trades.length, 5);
  const receipt = orderReceipt(rows, owner, evidence);
  assert.deepEqual(receipt.fills.map(f => [f.id, f.shares, f.price]), [['t-1', 3, .4], ['t-2', 2, .55]]);
  assert.equal(receipt.status, 'partial');
  assert.equal(receipt.filled, 5);
  assert.equal(receipt.gross, 2.3);
  assert.equal(receipt.average, .46);
  assert.equal(receipt.fees, undefined);
  assert.equal(receipt.net, undefined);
  assert.equal(receipt.unfilled, 5);
  assert.equal(receipt.remainder, 'resting');
  assert.equal(receipt.reserved, 2.75);
  assert.equal(receipt.released, undefined);
  const canceled = orderReceipt(rows, owner, snapshot({ status: 'CANCELED_MARKET_RESOLVED',
    sizeMatched: '5' }, evidence.trades));
  assert.equal(canceled.status, 'partial');
  assert.equal(canceled.remainder, 'canceled');
  assert.equal(canceled.reserved, 0);
  assert.equal(canceled.released, 2.75);
  assert.equal(canceled.gross, 2.3);
  const historical = orderReceipt(rows, owner, { ...evidence, order: null });
  assert.equal(historical.status, 'pending');
  assert.equal(historical.filled, 5);
  assert.equal(historical.reserved, undefined);
  assert.equal(historical.released, undefined);
  await assert.rejects(fetchOrderEvidence(client, { ...owner, signer: 'different' }, attempt));
  await assert.rejects(fetchOrderEvidence(client, owner, { ...rows, subject: 'wrong' }));
  assert.equal(fetched, 3);
});

test('a truncated account read or wallet change cannot certify a release', async t => {
  const { fetchOrderEvidence } = api(t);
  const current = { ...owner };
  const client = {
    account: current, fetchOrder: async () => ({ ...order, status: 'CANCELED' }),
    async *listAccountTrades() { yield { items: [], hasMore: false, limitReached: true }; },
  } as unknown as SecureClient;
  const evidence = await fetchOrderEvidence(client, owner, attempt);
  assert.equal(evidence.complete, false);
  assert.equal(orderReceipt(attempt, owner, evidence).released, undefined);
  const read = fetchOrderEvidence(client, owner, attempt);
  current.wallet = 'changed';
  await assert.rejects(read);
});

test('contradictory or incomplete order, trade, ownership or amount evidence stays unresolved', () => {
  const partial = snapshot({ sizeMatched: '3' }, [taker]);
  for (const bad of [
    { id: 'later' }, { conditionId: 'wrong' }, { makerAddress: 'other' }, { side: 'SELL' },
    { assetId: '111' }, { sizeMatched: '5' }, { originalSize: '1' }, { price: '0.39' }, { orderType: 'GTC' },
  ]) {
    assert.equal(orderReceipt(attempt, owner, snapshot({ sizeMatched: '3', ...bad }, [taker])).status, 'pending');
  }
  for (const bad of [
    { side: 'SELL' }, { price: '0.400001' }, { makerAddress: 'other' }, { assetId: '111' },
    { conditionId: 'wrong' }, { size: '3.4' }, { status: 'FAILED' }, { price: '0x10' },
    { makerOrders: maker.makerOrders },
  ]) {
    const receipt = orderReceipt(attempt, owner, { ...partial, trades: [taker, { ...taker, ...bad }] });
    assert.equal(receipt.status, 'pending');
    assert.equal(receipt.filled, undefined);
    assert.equal(receipt.released, undefined);
  }
  assert.equal(orderReceipt({ ...attempt, tradeIds: ['missing'] }, owner, partial).status, 'pending');
  assert.equal(orderReceipt(attempt, owner, snapshot({ status: 'CANCELED', associateTrades: ['missing'] })).released, undefined);
  assert.equal(orderReceipt(attempt, owner, snapshot({ sizeMatched: '3' }, [{ ...taker, status: 'MINED' }])).status, 'pending');
  assert.equal(orderReceipt(attempt, owner, snapshot({ sizeMatched: '2' },
    [{ ...maker, makerOrders: [maker.makerOrders[1], maker.makerOrders[1]] }])).status, 'pending');
});

test('FOK requires a full execution, expired partial sales release shares and fees stay unknown', () => {
  const market = { ...attempt, orderType: 'FOK' as const };
  const filled = { orderType: 'FOK', sizeMatched: '10', status: 'MATCHED' };
  assert.equal(orderReceipt(market, owner, snapshot(filled, [])).status, 'pending');
  assert.equal(orderReceipt(market, owner, snapshot({ ...filled, sizeMatched: '3' }, [taker])).status, 'pending');
  const result = orderReceipt(market, owner, snapshot(filled, [{ ...taker, size: '10' }]));
  const improved = snapshot({ ...filled, sizeMatched: '11' }, [{ ...taker, size: '11' }]);
  assert.equal(orderReceipt(market, owner, improved).status, 'filled');
  improved.trades[0].price = '0.55';
  assert.equal(orderReceipt(market, owner, improved).status, 'pending');
  assert.equal(result.status, 'filled');
  assert.equal(result.gross, 4);
  assert.equal(result.filled, 10);
  assert.equal(orderReceipt(market, owner, snapshot({ ...filled, status: 'CANCELED', sizeMatched: '0' })).status, 'not_filled');
  const sold = orderReceipt({ ...attempt, kind: 'sell' }, owner,
    snapshot({ side: 'SELL', sizeMatched: '3', status: 'EXPIRED' }, [{ ...taker, side: 'SELL', price: '0.6' }]));
  assert.equal(sold.status, 'partial');
  assert.equal(sold.released, 7);
  assert.equal(sold.gross, 1.8);
  assert.equal(sold.net, undefined);
});

test('only definite SDK refusals persist a reason, including restore across sessions', async t => {
  const { postReviewedOrder } = api(t);
  for (const [code, expected] of [
    [OrderResponseErrorCode.FOK_NOT_FILLED, 'not_filled'],
    [OrderResponseErrorCode.INVALID_NONCE, 'rejected'],
    ['unexpected', 'pending'],
  ] as const) {
    let raw: string | null = null;
    const store = { getItem: async () => raw, setItem: async (_: string, value: string) => { raw = value; } };
    const start = () => operations.createOperationGuard(store, () => true);
    const params = { side: 'BUY' as const, orderType: 'FOK' as const, tokenID: target.assetId, amount: 3, maxSpend: 3, price: .3 };
    const client = {
      account: { ...owner, walletType: WalletType.DEPOSIT_WALLET },
      createMarketOrder: async () => ({ ...params, maker: owner.wallet, tokenId: target.assetId, expiration: 0,
        signer: owner.wallet, signatureType: SignatureType.POLY_1271, builder: 'fixture',
        makerAmount: '3000000', takerAmount: '10000000' }),
      postOrder: async () => ({ ok: false, code }),
    } as unknown as SecureClient;
    await start().start(buy, null, () => true, ctx => postReviewedOrder(client, owner, params, {
      maker: 3_000_000n, taker: 10_000_000n, builder: 'fixture', expires: Date.now() + 50_000,
    }, ctx, async () => true));
    const [result] = await start().list(owner);
    assert.equal(result.orderType, 'FOK');
    assert.equal(orderReceipt(result, owner).status, expected);
    assert.equal(result.state, expected === 'pending' ? 'pending' : 'failed');
    const restore = (extra: object) => {
      raw = JSON.stringify({ owner: operations.operationKey(owner), rows: [{ ...result, ...extra }] });
      return start().list(owner);
    };
    await assert.rejects(restore({ orderType: 'FAK' }));
    await assert.rejects(restore({ refusal: 'unexpected' }));
    await assert.rejects(restore({ refusal: 'not_filled', orderId: 'wrong' }));
    assert.equal((await restore({ refusal: undefined, orderType: undefined }))[0].orderType, undefined);
  }
});

function mountedReceipt(t: TestContext) {
  const f = navigationFixture();
  const native = {
    Modal: 'Modal', View: 'View', Text: 'Text', ScrollView: 'ScrollView', Pressable: 'Pressable',
    StyleSheet: { create: (s: unknown) => s }, AppState: {
      currentState: 'active', addEventListener: () => ({ remove() {} }),
    },
    AccessibilityInfo: { setAccessibilityFocus() {} }, findNodeHandle: () => null,
  };
  const activity = f.load('polymarketActivityState.ts', {
    '@/features/polymarket/formatPolymarketMoney': {}, '@/features/polymarket/formatPolymarketTitle': {},
    '@/features/polymarket/positionSellQuotes': {}, '@/features/polymarket/polymarketActivityStatus': {},
  });
  const details = f.load('components/PolymarketActivityDetailModal.tsx', {
    'react-native': native, '@/features/polymarket/polymarketActivityState': activity,
    '@/features/polymarket/formatPolymarketMoney': {},
  });
  const event = {
    id: target.eventId, parentEventId: target.rootEventId, markets: [{ id: target.marketId, version: 'v2',
      conditionId: target.conditionId, question: 'Liverpool goals over 2.5?', outcomes: {
        yes: { positionId: '111', label: 'Over' }, no: { positionId: '222', label: 'Under' },
      } }],
  };
  const client = { account: { ...owner } };
  const harness = {
    client, event, f, rows: [attempt],
    read: async (_entry: operations.OperationAttempt, _signal: AbortSignal) => snapshot(),
    onEvent: (_event: unknown) => {}, resync: () => {},
  };
  const sheets = f.load('OrderReceiptSheet.tsx', {
    'react-native': native,
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({ client, tradingAddress: client.account.wallet,
      signer: { descriptor: { address: client.account.signer } } }) },
    './catalog/client': { client: { fetchEvent: async () => event } }, './catalog/model': model,
    './components/PolymarketActivityDetailModal': details, './operationGuard': operations,
    './operationRecovery': recovery, './orderReceipt': receipts,
    './polymarket.api': {
      fetchOrderEvidence: (_: unknown, user: operations.OperationOwner, row: operations.OperationAttempt, signal: AbortSignal) => {
        assert.equal(user.wallet, owner.wallet);
        return harness.read(row, signal);
      },
    },
    './polymarket.navigation': navigation, './polymarketActivityState': activity, './position/positionLink': positions,
    './usePolymarketUserStream': {
      usePolymarketUserStream: (current: unknown, onEvent: typeof harness.onEvent, resync: typeof harness.resync) => {
        if (current) { harness.onEvent = onEvent; harness.resync = resync; }
      },
    },
  });
  let tree!: ReactTestRenderer;
  const profile = () => React.createElement(sheets.OrderReceipts, { client, owner, rows: harness.rows });
  const text = () => JSON.stringify(tree.toJSON());
  const mount = (element: React.ReactElement = profile()) => act(async () => { tree = create(element); });
  const update = (element: React.ReactElement = profile()) => act(async () => tree.update(element));
  const find = (type: string) => tree.root.findByType(type as never);
  const press = (label: string | boolean) => act(async () => {
    const button = tree.root.findAllByType('Pressable' as never).find(({ props, children }) =>
      typeof label === 'boolean' ? props.accessibilityState?.expanded === label :
        props.accessibilityLabel?.startsWith(label) || children.some(node =>
          typeof node !== 'string' && node.children.includes(label)));
    assert(button, 'Missing button ' + label);
    button.props.onPress();
  });
  t.after(async () => { if (tree) await act(() => tree.unmount()); });
  return Object.assign(harness, { sheets, text, mount, update, find, press });
}

test('mounted profile keeps both purchases separate after a sale, supports Back and exact position or market links', async t => {
  const h = mountedReceipt(t);
  h.rows = [
    { ...attempt, id: 'sale', orderId: 'sold', kind: 'sell' },
    { ...attempt, id: 'purchase-2', orderId: 'second' },
    { ...attempt, id: 'move', orderId: 'funding', kind: 'move' },
    attempt,
  ];
  let next: unknown;
  h.f.router.push = href => { next = href; };
  h.read = async ({ orderId, kind }) => {
    const price = orderId === 'original' ? '0.42' : '0.55';
    const side = kind.toUpperCase();
    return snapshot({ id: orderId, side, status: 'MATCHED', sizeMatched: '10' },
      [{ ...taker, id: 'fill-' + orderId, takerOrderId: orderId!, side, price, size: '10' }]);
  };
  await h.mount();
  assert.doesNotMatch(h.text(), /funding/);
  await h.press('Open receipt second');
  assert.match(h.text(), /5.5 pUSD/);
  await act(async () => h.find('Modal').props.onRequestClose());
  assert.doesNotMatch(h.text(), /Order filled/);
  await h.press('Open receipt sold');
  await h.press(false);
  assert.match(h.text(), /You received/);
  await h.press('Close receipt');
  await h.press('Open receipt original');
  assert.match(h.text(), /Liverpool goals over 2.5/);
  assert.match(h.text(), /Under/);
  assert.match(h.text(), /4.2 pUSD/);
  await h.press(false);
  assert.match(h.text(), /fill-original/);
  assert.match(h.text(), /Unavailable/);
  assert.doesNotMatch(h.text(), /fill-second|fill-sold|5.5 pUSD/);
  await h.press('View total position');
  assert.deepEqual(next, positions.ownedPositionHref({
    asset: target.assetId, conditionId: target.conditionId, proxyWallet: owner.wallet,
  }));
  await h.press('Open receipt original');
  h.rows = h.rows.slice();
  await h.update();
  assert.match(h.text(), /4.2 pUSD/);
  await h.press('View market');
  assert.deepEqual(next, navigation.getPolymarketInspectionHref(target));
});

test('rollback keeps historical receipts readable without a link to a trading surface', async t => {
  const h = mountedReceipt(t);
  await h.mount(React.createElement(h.sheets.OrderReceipts, {
    client: h.client, owner, rows: h.rows, recoveryOnly: true,
  }));
  await h.press('Open receipt original');
  assert.match(h.text(), /Order resting/);
  assert.doesNotMatch(h.text(), /View market|View open order|View total position/);
  await h.press('Close receipt');
});

test('receipt loading, empty, failed and stale reads retry in place. Stream hints invalidate lagging reads', async t => {
  const h = mountedReceipt(t);
  let resolve!: (result: OrderEvidence) => void;
  let aborted!: AbortSignal;
  h.read = async (_row, signal) => {
    aborted = signal;
    return new Promise<OrderEvidence>(done => { resolve = done; });
  };
  await h.mount();
  await h.press('Open receipt original');
  assert.match(h.text(), /Checking the latest/);
  h.read = async () => ({ ...snapshot(), order: null });
  await act(async () => h.resync());
  assert(aborted.aborted);
  await act(async () => resolve(snapshot({ status: 'CANCELED' })));
  assert.match(h.text(), /No verified execution details/);
  assert.doesNotMatch(h.text(), /Released from order/);
  h.read = async () => snapshot();
  await h.press('Refresh receipt');
  assert.match(h.text(), /Order resting/);
  h.read = async () => { throw Error('network'); };
  await act(async () => h.resync());
  assert.match(h.text(), /out of date/);
  assert.match(h.text(), /5.5 pUSD/);
  h.read = async () => snapshot();
  await h.press('Retry');
  const fill = () => h.onEvent({ type: 'trade', payload: maker });
  await act(async () => { fill(); fill(); });
  assert.match(h.text(), /Pending confirmation/);
  assert.doesNotMatch(h.text(), /5.5 pUSD/);
  h.read = async () => snapshot({ sizeMatched: '2' }, [maker, maker]);
  await act(async () => h.resync());
  assert.match(h.text(), /Partially filled/);
  assert.match(h.text(), /4.4 pUSD/);
  await act(async () => h.onEvent({ type: 'order', payload: { id: 'original', orderEventType: 'CANCELLATION' } }));
  assert.match(h.text(), /Pending confirmation/);
  h.read = async () => snapshot({ sizeMatched: '2', status: 'CANCELED' }, [maker]);
  await act(async () => h.resync());
  assert.match(h.text(), /Released from order/);
  assert.match(h.text(), /4.4 pUSD/);
  h.client.account.wallet = 'other';
  await h.update();
  assert.equal(h.text(), 'null');
});

test('an exact invalid order suppresses a stale live reserve until an authoritative invalid read', async t => {
  const h = mountedReceipt(t);
  await h.mount();
  await h.press('Open receipt original');
  assert.match(h.text(), /Order resting/);
  const invalid = (id: string) => h.onEvent({ type: 'order', payload: {
    id, orderEventType: 'UPDATE', status: 'INVALID', sizeMatched: '0',
  } });
  await act(async () => invalid('unrelated'));
  assert.match(h.text(), /Order resting/);
  await act(async () => invalid('original'));
  assert.match(h.text(), /Pending confirmation/);
  assert.doesNotMatch(h.text(), /Reserved|Released from order/);
  h.read = async () => snapshot({ status: 'INVALID' });
  await act(async () => h.resync());
  assert.match(h.text(), /Order rejected/);
  h.read = async () => snapshot();
  await act(async () => h.resync());
  assert.match(h.text(), /Pending confirmation/);
});

test('failed settlement contradicts the same trade ID even after the order looked fully filled', async t => {
  const h = mountedReceipt(t);
  const execution = { ...taker, size: '10' };
  h.read = async () => snapshot({ status: 'MATCHED', sizeMatched: '10' }, [execution]);
  await h.mount();
  await h.press('Open receipt original');
  assert.match(h.text(), /Order filled/);
  await act(async () => h.onEvent({ type: 'trade', payload: { ...execution, status: 'TRADE_STATUS_FAILED' } }));
  await act(async () => h.resync());
  assert.match(h.text(), /Pending confirmation/);
  assert.doesNotMatch(h.text(), /Order filled|4 pUSD|View total position/);
});

test('private matched allocations require the same maker amount and asset, not just a matching ID', () => {
  for (const leg of [{ price: '0.54' }, { matchedAmount: '3' }, { assetId: '111' }]) {
    const progress = receipts.receiptProgress();
    progress.observe({ type: 'trade', payload: { ...maker,
      makerOrders: [maker.makerOrders[0], { ...maker.makerOrders[1], ...leg }] } }, attempt, owner);
    assert.equal(progress.reconcile(attempt, owner, snapshot({ sizeMatched: '2' }, [maker])).status, 'pending');
  }
  const progress = receipts.receiptProgress();
  progress.observe({ type: 'trade', payload: maker }, attempt, owner);
  const stale = { ...maker, makerOrders: [{ ...maker.makerOrders[1], matchedAmount: '1' }] };
  assert.equal(progress.reconcile(attempt, owner, snapshot({ sizeMatched: '1' }, [stale])).status, 'pending');
  assert.equal(progress.reconcile(attempt, owner, snapshot({ sizeMatched: '2' }, [maker])).status, 'partial');
});

test('a cancellation signal waits for the FOK rejection read and never displays a resting reserve', async t => {
  const h = mountedReceipt(t);
  h.rows = [{ ...attempt, orderType: 'FOK' }];
  h.read = async () => snapshot({ orderType: 'FOK', status: 'UNMATCHED' });
  await h.mount();
  await h.press('Open receipt original');
  await act(async () => h.onEvent({ type: 'order', payload: { id: 'original', orderEventType: 'CANCELLATION' } }));
  assert.match(h.text(), /Pending confirmation/);
  h.read = async () => snapshot({ orderType: 'FOK', status: 'CANCELED' });
  await act(async () => h.resync());
  assert.match(h.text(), /Not filled/);
  assert.doesNotMatch(h.text(), /Reserved|Released from order/);
});

test('real BuyConfirmation closes the review and opens the scoped receipt only for its owner', async t => {
  const h = mountedReceipt(t);
  const { BuyConfirmation } = h.f.load('TradingConfirmation.tsx', {
    './accessReads': {}, './accessReturn': {}, './limitBuy': {}, './marketBuy': {},
    './OperationConfirm': { OperationConfirm: 'Hold' }, './operationGuard': operations,
    './operationRecovery': recovery, './tradePermissions': {}, './orderUnits': {},
    './polymarket.api': {}, './OrderReceiptSheet': h.sheets,
  });
  let closed = 0;
  h.event.markets[0].outcomes.no.positionId = 'different';
  const host = () => React.createElement(h.sheets.OrderReceiptScope, null, React.createElement(BuyConfirmation, {
    client: h.client, owner, quote: { review: { target, signature: 'review', expires: Date.now() + 5000 } },
    context: { eligible: true }, amount: '3', close: () => { closed++; },
  }));
  await h.mount(host());
  assert.doesNotMatch(h.text(), /Order resting/);
  await act(async () => h.find('Hold').props.onResolved(attempt));
  assert.equal(closed, 1);
  assert.match(h.text(), /Order resting/);
  assert.doesNotMatch(h.text(), /Liverpool goals over 2.5/);
  await h.press('Close receipt');
  await act(async () => h.find('Hold').props.onRefused({ ...attempt, orderId: undefined, state: 'failed', refusal: 'not_filled' }));
  assert.equal(closed, 2);
  assert.match(h.text(), /Not filled/);
  h.client.account.signer = 'other';
  await h.update(host());
  assert.doesNotMatch(h.text(), /Not filled/);
});

function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { wait, open };
}

for (const scenario of ['accepted', 'refused', 'pending', 'pre-dispatch', 'dismiss', 'back', 'switch'] as const) {
  test('mounted draft survives only its own post-dispatch feedback during a private refresh: ' + scenario, async t => {
    const h = mountedReceipt(t);
    const { f, client } = h;
    let raw: string | null = null;
    const storage = { getItem: async () => raw, setItem: async (_: string, value: string) => { raw = value; } };
    const confirm = f.load('OperationConfirm.tsx', {
      './navigationSession': { isPolymarketPreviewEnabled: () => true },
      './operationGuard': operations, '@react-native-async-storage/async-storage': storage,
      '@/components/ui/HoldToConfirm': 'Hold',
      'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
        Pressable: 'Pressable', Text: 'Text', View: 'View', StyleSheet: { create: (s: unknown) => s } },
    }, { process: { env: { EXPO_PUBLIC_POLYMARKET_OPERATIONS: '1' } } });
    const ack = gate();
    const quote = gate();
    let posts = 0;
    const trading = f.load('TradingConfirmation.tsx', {
      './accessReads': {}, './accessReturn': access, './limitBuy': {}, './marketBuy': {},
      './OperationConfirm': confirm, './operationGuard': operations,
      './operationRecovery': recovery, './tradePermissions': {}, './orderUnits': { units: () => 1n },
      './polymarket.api': {
        postReviewedOrder: async (_c: unknown, _o: unknown, _p: unknown, _e: unknown, ctx: operations.DispatchContext) => {
          if (scenario === 'pre-dispatch') await ack.wait;
          await ctx.beforeDispatch({ orderType: 'GTD' });
          posts++;
          await ack.wait;
          if (scenario === 'pending') return 'pending';
          if (scenario === 'refused') {
            await ctx.recordIds({ refusal: 'rejected' });
            return 'failed';
          }
          await ctx.recordIds({ orderId: 'original' });
          return 'accepted';
        },
      }, './OrderReceiptSheet': h.sheets,
    });
    let reads = 0;
    let notify!: (event: unknown) => void;
    const review = { target, expires: Date.now() + 60_000, order: { amount: 3 }, signature: 'original' };
    const { AccessDraftSheet } = f.load('AccessDraftSheet.tsx', {
      '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({
        client, signer: { descriptor: { address: client.account.signer } }, tradingAddress: client.account.wallet,
        isLoading: false, isReady: true, canSignLocally: true,
      }) },
      '@/hooks/usePrivyWallet': { usePrivyWallet: () => ({ isReady: true, userId: 'owner' }) },
      '@/hooks/useFocusedAppStateInterval': {
        useFocusedAppStateInterval(callback: (valid: () => boolean) => void, _delay: number,
          { enabled, resetKey }: { enabled: boolean; resetKey: unknown }) {
          const latest = React.useRef(callback);
          latest.current = callback;
          React.useEffect(() => {
            if (!enabled) return;
            let current = true;
            latest.current(() => current);
            return () => { current = false; };
          }, [enabled, resetKey]);
        },
      },
      '@/features/wallet/components/ConnectionSheet': { ConnectionSheet: 'Connect' },
      '@/features/wallet/components/useConnectionSheet': { useConnectionSheet: () => ({ visible: false }) },
      './components/OrderComposerSheet': {
        OrderComposerSheet: ({ access, onClose }: { access: { confirm?: (input: unknown) => React.ReactNode }; onClose(): void }) =>
          React.createElement('Composer', { onClose }, access.confirm?.({ mode: 'market', review })),
      },
      './components/orderComposerMath': { initialLimitInput: () => '55' }, './accessReturn': access,
      './accessReads': { readDraft: async () => {
        if (++reads > 1) await quote.wait;
        return { target, rules: { question: 'Goals' }, access: { venue: 'open', approved: true, availableCash: 5 } };
      } },
      './polymarket.errors': {}, './orderbookQuote': { getBestAsk: () => .55, depthLevels: () => ({}) },
      './usePolymarketMarketStream': { usePolymarketMarketStream: () => ({ books: {}, closed: [] }) },
      './usePolymarketUserStream': { isPolymarketTradeEvent: () => false,
        usePolymarketUserStream(_: unknown, event: typeof notify) { notify = event; } },
      './TradingConfirmation': trading, './OrderReceiptSheet': h.sheets,
    });
    function Host() {
      const [visible, set] = React.useState(true);
      return React.createElement(h.sheets.OrderReceiptScope, null,
        visible && React.createElement(AccessDraftSheet, { close: () => set(false),
          request: { target, side: target.side, label: 'Under', price: .55, question: 'Goals' } }));
    }
    const host = () => React.createElement(Host);
    await h.mount(host());
    await act(async () => h.find('Hold').props.onConfirm());
    const latest = async (): Promise<operations.OperationAttempt> => (await confirm.operations.list(owner))[0];
    assert.equal((await latest()).state, scenario === 'pre-dispatch' ? 'prepared' : 'pending');
    await act(async () => notify({ type: 'order' }));
    assert.doesNotMatch(h.text(), /Hold to buy/);
    await act(async () => quote.open());
    assert.equal(reads, 2);
    assert.doesNotMatch(h.text(), /Hold to buy/);
    if (scenario === 'switch') client.account.wallet = 'different';
    if (scenario === 'back') f.screenFocused = false;
    if (scenario === 'dismiss') await act(async () => h.find('Composer').props.onClose());
    await h.update(host());
    await act(async () => ack.open());
    assert.equal(posts, scenario === 'pre-dispatch' ? 0 : 1);
    assert.equal((await latest()).state, scenario === 'pre-dispatch' || scenario === 'refused' ? 'failed' :
      scenario === 'pending' ? 'pending' : 'accepted');
    if (scenario === 'accepted' || scenario === 'refused') {
      assert.match(h.text(), scenario === 'accepted' ? /Order resting/ : /Order rejected/);
      assert.doesNotMatch(h.text(), /Hold to buy|Composer/);
    } else {
      assert.doesNotMatch(h.text(), /Order resting|Order rejected|Order receipts/);
      if (scenario === 'pending') assert.doesNotMatch(h.text(), /Hold to buy/);
    }
  });
}
