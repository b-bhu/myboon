import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createPublicClient, type Activity, type Position, type SecureClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as historyTab from '../portfolio/polymarket/PolymarketHistoryTab';
import { polymarketView } from '../wallet/app-view/polymarket-view.fixture';
import * as timeline from './activityTimeline';
import { type HistorySources, buildTimeline, redeemEvidence } from './activityTimeline';
import * as access from './accessReturn';
import * as moves from './moveTransfer';
import { navigationFixture } from './navigationSession.fixture';
import * as operations from './operationGuard';
import * as recovery from './operationRecovery';
import * as receipts from './orderReceipt';
import type { OrderSnapshot } from './orderLifecycle';
import type { HistoryTrade, OpenOrder, HistoryCursor } from './polymarket.api';
import * as navigation from './polymarket.navigation';
import * as positions from './position/positionLink';

const owner = { signer: '0x' + '1'.repeat(40), wallet: '0x' + '2'.repeat(40) };
const hash = (s: string) => '0x' + s.repeat(64);
const target = { eventId: '21', rootEventId: '20', marketId: '58', side: 'no' as const,
  conditionId: hash('a'), assetId: '222', version: 'v2' as const };
const { conditionId, assetId } = target;
const now = 1_700_000_000_000;
const subject = conditionId + ':' + assetId;
const placement: operations.OperationAttempt = { id: 'attempt', subject, createdAt: now, state: 'accepted',
  kind: 'buy', target, orderId: 'first', orderType: 'GTD' };
const order: OpenOrder = { id: 'first', market: conditionId, side: 'BUY', asset_id: assetId, outcome: 'Under',
  status: 'LIVE', created_at: now, price: '0.45', original_size: '9', size_matched: '5', order_type: 'GTD' };
const trade = (id: string, orderId: string, changes: Record<string, unknown> = {}) => ({
  id, takerOrderId: orderId, makerAddress: owner.wallet, conditionId, assetId, outcome: 'Under',
  traderSide: 'TAKER', side: 'BUY', status: 'CONFIRMED', matchedAt: new Date(now).toISOString(),
  size: '5', price: '0.4', makerOrders: [], transactionHash: hash('1'), ...changes,
} as unknown as HistoryTrade);
const activity = (type: string, changes: Record<string, unknown> = {}) => ({
  wallet: owner.wallet, conditionId, assetId, outcome: 'Under', type, timestamp: now, side: 'BUY',
  amount: '2', price: '0.4', shares: '5', isCombo: false, transactionHash: hash('1'), ...changes,
} as unknown as Activity);
const closed = { wallet: owner.wallet, conditionId, assetId, status: 'CLOSED', lastEventAt: now + 100 } as Position;
const empty: HistorySources = { attempts: [], activity: [], trades: [], closed: [], moves: [] };
const events = (patch: Partial<HistorySources>) => buildTimeline(owner, { ...empty, ...patch }).items;

const { historySource } = navigationFixture().load('polymarketActivityState.ts', {
  '@/features/polymarket/formatPolymarketTitle': {}, '@/features/polymarket/positionSellQuotes': {},
  '@/features/polymarket/formatPolymarketMoney': {}, '@/features/polymarket/polymarketActivityStatus': {},
}) as typeof import('./polymarketActivityState');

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

test('SDK transaction + claim replay keeps one economic row, exact claim amount, wallet, index and milliseconds', async t => {
  const base = { proxy_wallet: owner.wallet, timestamp: now / 1000, transaction_hash: hash('1'),
    condition_id: conditionId, token_id: assetId, side: 'BUY', size: 5, usdc_size: 2, price: 0.4,
    outcome: 'Under', outcome_index: 1, title: 'Side', slug: 'slug', event_slug: 'event', type: 'TRADE' };
  const sdk = createPublicClient({ fetch: async () => Response.json({
    data: [base, { ...base, type: 'REDEEM', usdc_size: '3.002' }],
    pagination: { limit: 100, offset: 0, has_more: false, next_cursor: null },
  }) });
  const client = { account: owner, listActivity: (query: { window: 'full' }) => {
    assert.equal(query.window, 'full');
    return sdk.listActivity({ ...query, user: owner.wallet });
  } } as unknown as SecureClient;
  const { items } = await api(t).fetchHistoryActivityPage(client, owner);
  const claim: operations.OperationAttempt = { id: 'claim', kind: 'claim', subject: conditionId,
    transactionHash: hash('1'), state: 'pending', createdAt: now - 50 };
  const rows = events({ activity: [...items, ...items], trades: [trade('fill', 'first')], attempts: [claim] });
  assert.equal(rows.length, 2);
  assert.equal(rows.filter(r => r.transactionHash === claim.transactionHash).length, 1);
  assert.deepEqual(rows.find(r => r.attempt?.id === 'claim')?.redemption, {
    wallet: owner.wallet, transactionHash: hash('1'), timestamp: now, conditionId, outcomeIndex: 1, amount: '3.002',
  });
  const missing = redeemEvidence(activity('REDEEM'), owner.wallet)!;
  assert.equal('outcomeIndex' in missing, false);
  assert.equal(redeemEvidence(activity('REDEEM', { isCombo: true }), owner.wallet), null);
  assert.equal(redeemEvidence(activity('REDEEM'), owner.signer), null);
  assert.equal(events({ activity: [activity('REDEEM', { transactionHash: hash('3') })], attempts: [claim] }).length, 2);
});

test('one SDK redemption transaction can settle both sides without crediting either leg to an unverified target', async () => {
  const base = { proxy_wallet: owner.wallet, timestamp: now / 1000, transaction_hash: hash('1'),
    condition_id: conditionId, type: 'REDEEM', size: 0, price: 0, title: 'Question', slug: 'slug', event_slug: 'event' };
  const client = createPublicClient({ fetch: async () => Response.json({
    data: [
      { ...base, outcome: 'Yes', outcome_index: 0, usdc_size: '3.002' },
      { ...base, outcome: 'No', outcome_index: 1, usdc_size: '2.000004' },
    ],
    pagination: { limit: 100, offset: 0, has_more: false, next_cursor: null },
  }) });
  const { items } = await client.listActivity({ user: owner.wallet, window: 'full' }).firstPage();
  const claim: operations.OperationAttempt = { id: 'claim', kind: 'claim', subject: conditionId, target,
    transactionHash: hash('1'), state: 'pending', createdAt: now - 50 };
  const proof = activity('TRADE', { transactionHash: hash('3'), outcomeIndex: 1, outcome: 'Not a label match' });
  for (const batch of [items, [...items].reverse()]) {
    for (const attempt of [claim, { ...claim, target: undefined }]) {
      const rows = events({ activity: [...batch, ...batch], attempts: [attempt] });
      assert.equal(rows.length, 3);
      const pending = rows.find(r => r.attempt)!;
      assert.equal(pending.status, 'Pending');
      assert.equal(pending.amount, undefined);
      assert.equal(pending.outcome, undefined);
      assert.equal(pending.related?.length, 2);
      assert.deepEqual(rows.filter(r => r.redemption).map(r => [r.outcome, r.amount]),
        [['Yes', '3.002'], ['No', '2.000004']]);
    }
    const verified = events({ activity: [proof, ...batch], attempts: [claim] });
    const matched = verified.find(r => r.attempt)!;
    assert.equal(matched.redemption?.outcomeIndex, 1);
    assert.equal(matched.amount, '2.000004');
    assert.equal(matched.outcome, 'No');
    assert.equal(verified.find(r => r.redemption?.outcomeIndex === 0)?.target, undefined);
    const conflicting = events({ activity: [proof, ...batch], attempts: [claim],
      closed: [{ ...closed, outcomeIndex: 0 }] });
    assert.equal(conflicting.find(r => r.attempt)?.amount, undefined);
    const wrongWallet = events({ activity: [...batch, activity('TRADE', { outcomeIndex: 1, wallet: owner.signer })],
      attempts: [claim] });
    assert.equal(wrongWallet.find(r => r.attempt)?.amount, undefined);
  }
});

test('trade identity ignores decimal padding only and compares exact strings for maker and taker allocations', () => {
  const a = activity('TRADE');
  const b = activity('TRADE', { shares: '5.000', price: '0.40', amount: '2.0000' });
  assert.equal(timeline.activityKey(a), timeline.activityKey(b));
  assert.equal(events({ activity: [a, b] }).length, 1);
  for (const change of [{ shares: '5.0000000000000001' }, { price: '0.40000000000000001' },
    { amount: '2.0000000000000001' }, { assetId: '111' }, { side: 'SELL' }, { conditionId: hash('c') }]) {
    assert.equal(events({ activity: [a, b, activity('TRADE', change)] }).length, 2);
  }
  const maker = (amount: string, price: string) => trade('one', 'other', { traderSide: 'MAKER', makerAddress: owner.signer,
    makerOrders: [{ orderId: 'first', makerAddress: owner.wallet, assetId, side: 'BUY', price, matchedAmount: amount }] });
  for (const pair of [[trade('one', 'first'), trade('one', 'first', { size: '5.00', price: '0.40' })],
    [maker('5.000', '0.4000'), maker('5', '0.4')]]) {
    const [row] = events({ activity: [a, b], trades: pair });
    assert.equal(row.status, 'Fill confirmed');
    assert.equal(row.fills.length, 1);
    assert.ok(!row.incomplete && !row.missingFills);
  }
  assert.ok(events({ trades: [maker('5.0000000000000001', '0.40'), maker('5', '0.4')] })[0].incomplete);
  assert.equal(events({ trades: [maker('9007199254.740993', '0.5')] })[0].gross, '4503599627.3704965');
});

test('the installed SDK accepts the closed-history filter and user scope', async t => {
  const sdk = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.searchParams.get('status'), 'CLOSED');
    assert.equal(url.searchParams.get('user'), owner.wallet);
    return Response.json({ data: [], pagination: { limit: 50, offset: 0, has_more: false, next_cursor: null } });
  } });
  const client = { account: owner, listPositions: (query: Parameters<typeof sdk.listPositions>[0]) =>
    sdk.listPositions({ ...query, user: owner.wallet }) } as unknown as SecureClient;
  assert.equal((await api(t).fetchHistoryClosedPage(client, owner)).items.length, 0);
});

test('multiple allocations retain only the user’s own maker leg, tie order and distinct fills after exit and re-entry', () => {
  const leg = { assetId, side: 'BUY', price: '0.44', outcome: 'Under', makerAddress: owner.wallet };
  const maker = trade('group', 'other', { traderSide: 'MAKER', makerAddress: 'other', assetId: '111', size: '99',
    price: '0.56', transactionHash: hash('2'), makerOrders: [
      { ...leg, orderId: 'first', matchedAmount: '2' }, { ...leg, orderId: 'second', matchedAmount: '4' },
      { ...leg, orderId: 'outsider', matchedAmount: '93', makerAddress: owner.signer },
    ] });
  const fills = [trade('start', 'first', { size: '3' }), maker, maker,
    trade('sale', 'sold', { side: 'SELL', size: '9', transactionHash: hash('3'), matchedAt: new Date(now + 100).toISOString() }),
    trade('again', 'new', { transactionHash: hash('4'), price: '0.9', matchedAt: new Date(now + 200).toISOString() })];
  const activities = [activity('TRADE', { shares: '3', amount: '1.2' }),
    activity('TRADE', { transactionHash: hash('2'), shares: '6', price: '0.44', amount: '2.64' })];
  const rows = events({ trades: fills, activity: activities, closed: [closed, closed], attempts: [placement],
    orders: Object.assign([], { closedOrders: [{ ...order, status: 'EXPIRED' }] }) });
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map(r => r.orderId), ['new', undefined, 'sold', 'first', 'second']);
  assert.equal(rows[1].amount, undefined);
  assert.equal(rows[2].title, 'Sale');
  assert.equal(rows[3].status, 'Partial / Expired');
  assert.deepEqual([rows[3].gross, rows[4].gross, rows[0].gross], ['2.08', '1.76', '4.5']);
  assert.deepEqual(rows[3].fills.map(r => [r.tradeId, r.price, r.shares]), [['start', '0.4', '3'], ['group', '0.44', '2']]);
  assert.equal(rows[4].fills[0].shares, '4');
  assert.deepEqual(events({ trades: fills.reverse(), closed: [closed] }).map(r => r.id), rows.map(r => r.id));
  const recent = events({ trades: [fills.at(-1)!], activity: [activity('TRADE')] });
  assert.equal(recent[0].missingFills, true);
});

test('status changes reconcile exact IDs without invented fees, timestamps or confirmed quantities', () => {
  const attempts = [placement];
  const trades = [trade('start', 'first')];
  const state = (orders: OrderSnapshot) => events({ attempts, trades, orders })[0];
  assert.equal(state([order]).status, 'Partial / Open');
  assert.equal(state(Object.assign([], { closedOrders: [{ ...order, status: 'CANCELED' }] })).status, 'Partial / Canceled');
  assert.equal(state(Object.assign([order], { current: () => false })).status, 'Pending verification');
  assert.equal(state([{ ...order, size_matched: '4' }]).status, 'Pending verification');
  assert.equal(state([{ ...order, asset_id: '111' }]).status, 'Pending verification');
  assert.equal(events({ attempts: [{ ...placement, orderId: undefined, state: 'pending' }] })[0].status, 'Pending');
  assert.equal(events({ trades: [trade('start', 'first', { status: 'TRADE_STATUS_FAILED' })] })[0].status, 'Fill failed');
  const both = events({ trades, activity: [activity('TRADE', { transactionHash: hash('2') })] });
  assert.equal(both.length, 2, 'same price and timestamp do not imply the same transaction');
  assert.ok(both.every(r => !('fees' in r)));
});

test('failed transfer and reviewed successor keep separate attempts, one withdrawal, and no guessed links for older rows', async () => {
  let raw: string | null = null;
  const store = { getItem: async () => raw, setItem: async (_: string, value: string) => { raw = value; } };
  const guard = operations.createOperationGuard(store, () => true);
  const intent = moves.transferIntent(owner);
  const first = await guard.start(intent, null, () => true, async ctx => {
    await ctx.beforeDispatch({ runId: 'a' });
    return 'failed';
  });
  const next = await guard.start(intent, first!.id, () => true, async ctx => {
    await ctx.beforeDispatch({ runId: 'b' });
    return 'completed';
  });
  const attempts = await guard.list(owner);
  const run = { id: 'a', direction: 'withdraw', phase: 'failed', attemptId: first!.id,
    createdAt: now, source: 5, sourceUnit: 'pUSD', receivedUnit: 'USDC', estimatedFees: .1,
    solana: 'CaseSensitive', destination: 'CaseSensitive', signature: null, transactionHash: null,
    received: undefined, transactionId: null } as moves.TransferEvidence;
  const later = { ...run, phase: 'credited' as const, id: 'b', attemptId: next!.id, received: 4.8, transactionHash: hash('8') };
  const withdrawal = activity('WITHDRAWAL', { transactionHash: hash('8'), amount: '5' });
  const rows = events({ attempts, moves: [run, later], activity: [withdrawal, withdrawal] });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.related?.[0]), ['move:b', 'move:a']);
  assert.equal(rows[0].amount, undefined);
  assert.equal(rows[1].amount, '5');
  assert.equal(rows[1].transfer?.received, 4.8);
  assert.equal(events({ moves: [run, later], attempts: attempts.map(a => ({ ...a, reviewedAfterId: undefined })) })
    .some(r => !!r.related), false);
  const data = JSON.parse(raw!);
  data.rows[0].reviewedAfterId = 'untrusted';
  raw = JSON.stringify(data);
  await assert.rejects(guard.list(owner));
});

test('paging uses the SDK cursors independently, retains a failed page, retries only its source, and stops at depth', async t => {
  const seen: string[] = [];
  let fail = true;
  const page = (name: string, item: Activity | Position | HistoryTrade) => ({
    firstPage: async () => {
      seen.push(name);
      return { items: [item], hasMore: true, nextCursor: name + '-next' };
    },
    from(cursor: string) {
      assert.equal(cursor, name + '-next');
      return { firstPage: async () => {
        seen.push(cursor);
        if (name === 'activity' && fail) throw Error('timeout');
        return { items: name === 'activity' ? [item, activity('DEPOSIT', { transactionHash: hash('3') })] : [item],
          hasMore: true, nextCursor: name + '-cap', limitReached: true };
      } };
    },
  });
  const client = {
    account: { ...owner }, listActivity: () => page('activity', activity('REDEEM')),
    listAccountTrades: () => page('trades', trade('one', 'first')),
    listPositions: () => page('closed', closed),
  } as unknown as SecureClient;
  const sdk = api(t);
  const ledger = historySource((cursor, signal) => sdk.fetchHistoryActivityPage(client, owner, cursor, signal), timeline.activityKey);
  const fills = historySource((cursor, signal) => sdk.fetchHistoryTradesPage(client, owner, cursor, signal), row => row.id);
  const exits = historySource((cursor, signal) => sdk.fetchHistoryClosedPage(client, owner, cursor, signal), timeline.closedKey);
  await Promise.all([ledger.refresh(), fills.refresh(), exits.refresh()]);
  await Promise.all([ledger.more(), fills.more(), exits.more()]);
  assert.equal(ledger.snapshot().status, 'failed');
  assert.equal(ledger.snapshot().items.length, 1);
  fail = false;
  await ledger.retry();
  assert.equal(ledger.snapshot().items.length, 2);
  for (const source of [ledger, fills, exits]) {
    assert.equal(source.snapshot().more, false);
    assert.equal(source.snapshot().capped, true);
    await source.more();
  }
  assert.deepEqual(seen, ['activity', 'trades', 'closed', 'activity-next', 'trades-next', 'closed-next', 'activity-next']);
  Object.assign(client.account, { wallet: owner.signer });
  await assert.rejects(sdk.fetchHistoryActivityPage(client, owner));
});

test('foreign rows, late responses and repeated cursors cannot become complete history', async t => {
  const sdk = api(t);
  const client = { account: { ...owner }, listActivity: () => ({
    firstPage: async () => ({ items: [activity('REDEEM', { wallet: owner.signer })], hasMore: false }),
  }) } as unknown as SecureClient;
  await assert.rejects(sdk.fetchHistoryActivityPage(client, owner));
  const source = historySource(async (cursor, signal) => {
    await Promise.resolve();
    return { items: [signal.aborted ? 'late' : cursor ?? 'head'], nextCursor: 'repeat' as HistoryCursor, hasMore: true };
  }, id => id);
  const request = source.refresh();
  source.stop();
  await request;
  assert.equal(source.snapshot().items.length, 0);
  await source.refresh();
  await source.more();
  assert.equal(source.snapshot().status, 'failed');
  assert.equal(source.snapshot().items.join(','), 'head,repeat');
});

async function mounted(t: TestContext, fixture: Partial<HistorySources>, broken = false, nested = false) {
  const f = navigationFixture();
  const state = { ...empty, ...fixture, broken, valid: false, orderReady: true, cursors: [] as string[], pushes: [] as unknown[],
    opened: [] as string[], solana: 'ExactSolana', apiKeys: [] as string[] };
  const client = { account: { ...owner } };
  const tab = f.load('components/PolymarketActivityRow.tsx', {
    '@/features/polymarket/polymarketActivityState': {}, '@/features/polymarket/components/PolymarketPositionRow': {},
    '@/features/polymarket/formatPolymarketMoney': {}, '@/features/portfolio/polymarket/PolymarketHistoryTab': historyTab,
  });
  const nestedReceipt = nested ? f.load('OrderReceiptSheet.tsx', {
    'react-native': { StyleSheet: { create: (s: unknown) => s },
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    '@/hooks/usePolymarketWallet': {}, './catalog/client': { client: { fetchEvent: async () => ({ markets: [] }) } },
    './catalog/model': {}, './components/PolymarketActivityDetailModal': { OrderReceiptDetail: 'ReceiptDetail' },
    './operationGuard': operations, './operationRecovery': recovery, './orderReceipt': receipts,
    './polymarket.api': { fetchOrderEvidence: async () => ({
      trades: [trade('one', 'first')], complete: true, order: {
        makerAddress: owner.wallet, assetId, conditionId, side: 'BUY', status: 'LIVE', price: '0.45', orderType: 'GTD',
        outcome: 'Under', sizeMatched: '5', originalSize: '9', id: 'first', createdAt: new Date(now).toISOString(),
      },
    }) },
    './polymarket.navigation': navigation, './polymarketActivityState': {}, './position/positionLink': positions,
  }) : { OrderReceiptSheet: 'OrderReceiptSheet' };
  const receipt = f.load('HistoryReceipt.tsx', {
    './operationRecovery': recovery, './accessReturn': access, './polymarket.navigation': navigation,
    './OrderReceiptSheet': nestedReceipt, './position/positionLink': positions,
    './position/readExposure': { verifyMarket: async () => state.valid ? { link: target, label: 'Under' } : null },
  });
  const page = (what: string, items: unknown[]) => {
    state.cursors.push(what);
    if (state.broken && what === 'transactions') throw Error('offline');
    return { items, hasMore: false };
  };
  const { HistoryFeed } = f.load('HistoryFeed.tsx', {
    '@react-native-async-storage/async-storage': { getItem: async (key: string) => {
      state.apiKeys.push(key);
      return JSON.stringify(state.moves);
    } },
    '@/hooks/useFocusedAppStateInterval': {
      useFocusedAppStateInterval: (read: () => void) => React.useEffect(() => { read(); }, [read]),
    },
    './polymarket.api': {
      fetchHistoryActivityPage: async () => page('transactions', state.activity),
      fetchHistoryTradesPage: async () => page('fills', state.trades),
      fetchHistoryClosedPage: async () => page('closed', state.closed),
      fetchOpenOrders: async (used: unknown, include: boolean) => {
        assert.equal(used, client);
        assert.equal(include, true);
        return state.orders ?? [];
      },
    },
    './polymarketActivityState': { historySource },
    './activityTimeline': timeline, './components/PolymarketActivityRow': tab, './HistoryReceipt': receipt,
    './moveTransfer': moves, './operationGuard': operations, './operationRecovery': recovery,
    './OperationConfirm': {
      CheckAction: ({ label, onPress }: { label: string; onPress(): void }) =>
        React.createElement('Pressable', { accessibilityLabel: label, onPress }),
      useOperations: () => ({ rows: state.attempts }),
    },
  });
  f.router.push = (next: unknown) => state.pushes.push(next);
  const render = () => React.createElement(HistoryFeed, { client, owner, solana: state.solana,
    onOpenOrder: state.orderReady ? (id: string) => state.opened.push(id) : undefined });
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(render(), { createNodeMock: element => ({ label: (element.props as { accessibilityLabel?: string }).accessibilityLabel }) });
  });
  t.after(() => act(() => tree.unmount()));
  const all = (type: string) => tree.root.findAllByType(type as never);
  const text = () => all('Text').map(n => [n.props.children].flat().join('')).join('|');
  const find = (match: RegExp) => all('Pressable').find(n => match.test(n.props.accessibilityLabel))?.props;
  const press = (match: RegExp) => act(async () => { const button = find(match); assert.ok(button, String(match)); await button.onPress(); });
  const update = () => act(async () => tree.update(render()));
  return { state, client, all, text, find, press, f, update };
}

test('mounted History retries one failed source, retains stale rows, and opens order, position and exact market with Back', async t => {
  const h = await mounted(t, { orders: [order], trades: [trade('one', 'first')], attempts: [placement],
    activity: [activity('DEPOSIT', { transactionHash: hash('8') })] }, true);
  assert.match(h.text(), /incomplete/);
  assert.ok(h.find(/^Buy, Partial/));
  assert.equal(h.state.apiKeys[0], 'myboon:polymarket:transfers:v1:' + JSON.stringify([owner.signer, owner.wallet, 'ExactSolana']));
  h.state.broken = false;
  await h.press(/^Retry transactions/);
  assert.equal(h.state.cursors.filter(name => name === 'fills').length, 1);
  assert.ok(h.find(/^Deposit,/));
  h.state.broken = true;
  await h.press(/^Refresh history/);
  assert.ok(h.find(/^Deposit,/));
  const label = h.find(/^Buy, Partial/)!.accessibilityLabel;
  await h.press(/^Buy, Partial/);
  assert.equal(h.all('Modal').length, 1);
  await h.press(/^Receipt details$/);
  assert.match(h.text(), /Original shares\|9/);
  assert.match(h.text(), /5 shares at 0.4 pUSD/);
  assert.match(h.text(), /Actual fee\|Unavailable/);
  assert.ok(h.find(/^View confirmed transaction/));
  await act(async () => h.all('Modal')[0].props.onRequestClose());
  assert.equal(h.all('Modal').length, 0);
  assert.equal(h.f.focused.at(-1), label);
  await h.press(/^Buy, Partial/);
  await h.press(/^View order$/);
  assert.deepEqual(h.state.opened, ['first']);
  await h.press(/^Buy, Partial/);
  await h.press(/^View total position/);
  assert.deepEqual(h.state.pushes[0], positions.ownedPositionHref({ conditionId, asset: assetId, proxyWallet: owner.wallet }));
  await h.press(/^Buy, Partial/);
  await h.press(/^View market/);
  assert.deepEqual(h.state.pushes[1], navigation.getPolymarketInspectionHref(target));
  await h.press(/^Buy, Partial/);
  await h.press(/^View order receipt/);
  assert.equal(h.all('OrderReceiptSheet')[0].props.attempt.id, placement.id);
  Object.assign(h.client.account, { wallet: owner.signer });
  await h.update();
  assert.equal(h.all('OrderReceiptSheet').length, 0);
  assert.ok(!h.find(/^Buy, Partial/));
});

test('nested receipt cannot fall through to local management when Wallet order review is unavailable', async t => {
  const h = await mounted(t, { orders: [order], trades: [trade('one', 'first')], attempts: [placement] }, false, true);
  h.state.orderReady = false;
  await h.update();
  await h.press(/^Buy, Partial/);
  assert.equal(h.find(/^View order$/), undefined);
  await h.press(/^View order receipt/);
  const detail = () => h.all('ReceiptDetail')[0].props;
  assert.equal(detail().receipt.remainder, 'resting');
  assert.equal(detail().orderLink, undefined);
  h.state.orderReady = true;
  await h.update();
  assert.equal(typeof detail().orderLink, 'function');
  h.state.orderReady = false;
  await h.update();
  assert.equal(detail().orderLink, undefined);
  assert.equal(h.all('OrderManager').length, 0);
  assert.deepEqual(h.state.opened, []);
});

test('refreshing with only decimal formatting changes retains the original receipt without a false stale warning', async t => {
  const h = await mounted(t, { activity: [activity('DEPOSIT', { amount: '2.00' })], trades: [trade('one', 'first')] });
  h.state.activity = [activity('DEPOSIT', { amount: '2' })];
  h.state.trades = [trade('one', 'first', { size: '5.000', price: '0.40' })];
  await h.press(/^Refresh history/);
  assert.doesNotMatch(h.text(), /incomplete/);
  assert.match(h.text(), /2.00 pUSD/);
  h.state.activity = [activity('DEPOSIT', { amount: '2.0000000000000001' })];
  await h.press(/^Refresh history/);
  assert.ok(h.find(/^Retry transactions/));
});

test('mounted empty and unavailable histories stay distinct, unsupported links keep their context and retry on demand', async t => {
  const h = await mounted(t, {});
  assert.match(h.text(), /No activity reported/);
  h.state.broken = true;
  await h.press(/^Refresh history/);
  assert.doesNotMatch(h.text(), /No activity reported/);
  h.state.broken = false;
  h.state.activity = [activity('TRADE', { title: 'Liverpool vs Everton' })];
  await h.press(/^Retry transactions/);
  await h.press(/^Buy,/);
  assert.match(h.text(), /Exact outcome link unavailable/);
  assert.equal(h.find(/^View market/), undefined);
  assert.equal(h.state.pushes.length, 0);
  h.state.valid = true;
  await h.press(/^Retry market link/);
  await h.press(/^View market/);
  assert.deepEqual(h.state.pushes[0], navigation.getPolymarketInspectionHref(target));
});

test('preview Wallet History mounts even when portfolio fails, without lifting the order gate or replaying legacy actions', async t => {
  const h = polymarketView(true, false, true, 'ProfileOperations');
  let tree!: ReactTestRenderer;
  const render = () => React.createElement(h.PolymarketAppView, { initialTab: 'history', evm: 'deposit', solana: 'solana' });
  await act(async () => { tree = create(render()); });
  t.after(() => act(() => tree.unmount()));
  const feed = () => tree.root.findAllByType('HistoryFeed' as never);
  assert.equal(feed()[0].props.solana, 'solana');
  assert.equal(feed()[0].props.onOpenOrder, undefined);
  const tabs = tree.root.findAll(node => node.props.activeTab === 'history' && !!node.props.onChange);
  await act(async () => tabs[0].props.onChange('positions'));
  assert.equal(tree.root.findByType('ProfileOperations' as never).props.recoveryOnly, true);
  await act(async () => tabs[0].props.onChange('history'));
  assert.equal(feed().length, 1);
  h.data.account = 'signed_out';
  await act(async () => tree.update(render()));
  assert.equal(feed().length, 0);
  assert.deepEqual(h.operations, []);
});
