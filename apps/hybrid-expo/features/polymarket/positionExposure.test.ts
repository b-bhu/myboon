import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createPublicClient, PositionFilterType, PositionStatus, type Activity, type Position } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { mapSdkPosition } from '@myboon/shared/wallet-summary';
import { buildPolymarketPositionsTab } from '../portfolio/polymarket/PolymarketPositionsTab';
import { navigationFixture } from './navigationSession.fixture';
import * as overview from './accountOverview';
import * as model from './catalog/model';
import * as quotes from './orderbookQuote';
import * as nav from './polymarket.navigation';
import * as projection from './position/exposure';
import { readBuyExposure } from './position/buyExposure';
import * as links from './position/positionLink';
import { isPolymarketTradeEvent } from './usePolymarketUserStream';
import type { OpenOrder } from './polymarket.api';

const owner = '0x' + 'a'.repeat(40);
const other = '0x' + 'b'.repeat(40);
const cid = (id: string) => '0x' + id[0].padStart(64, '0');
const target = { owner, conditionId: cid('1'), heldAsset: '12' };
const labels = ['Yes', 'No'];

function market(id: string, negRisk = false) {
  return {
    id, slug: 'question-' + id, question: 'Will ' + id + ' win?', groupItemTitle: 'Candidate ' + id,
    active: true, closed: false, acceptingOrders: true, version: 'v2', negRisk,
    conditionId: cid(id), outcomes: labels, positionIds: [id + '1', id + '2'], clobTokenIds: ['91', '92'],
  };
}
type Example = 'plain' | 'fast' | 'sports' | 'restricted';
function sdk(exclusive = false, example: Example = 'plain') {
  const markets = [market('1', exclusive), market('2', exclusive)];
  if (example === 'sports') Object.assign(markets[0], { sportsMarketType: 'moneyline' });
  if (example === 'fast') {
    markets.pop();
    markets[0].outcomes = ['Up', 'Down'];
  }
  const event = { id: '90', title: 'Election', description: 'Only one candidate can win.', slug: 'election',
    active: true, closed: false, negRisk: exclusive, markets, restricted: example === 'restricted',
    ...(example === 'fast' ? { slug: 'btc-updown-5m-123', startTime: new Date(Date.now() - 5_000).toISOString(),
      endDate: new Date(Date.now() + 295_000).toISOString() } : {}),
  };
  return createPublicClient({ fetch: async input => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    if (path === '/events/90') return Response.json(event);
    assert.equal(path, '/markets/keyset');
    return Response.json({ markets: [{ ...markets[0], events: [{ id: '90' }] }] });
  } });
}
function position(id: string, size: number, changes: object = {}) {
  const index = Number(id[1]) - 1;
  return {
    wallet: owner, eventId: '90', assetId: id, conditionId: cid(id), outcomeIndex: index, outcome: labels[index],
    slug: 'question-' + id[0], eventSlug: 'election', status: 'OPEN', redeemable: false, title: 'Election',
    currentSize: String(size), totalSize: String(size), currentValue: String(size * .6), currentPrice: '.6',
    avgPrice: '.5', entryCostUsdc: String(size * .5), entryFeesUsdc: '0', totalCostUsdc: String(size * .5),
    realizedPnl: '0', unrealizedPnl: String(size * .1), ...changes,
  } as unknown as Position;
}
function trade(id: string, shares: number, amount: number, timestamp: number): Activity {
  return {
    wallet: owner, conditionId: cid(id), assetId: id, type: 'TRADE', isCombo: false,
    transactionHash: 'tx' + timestamp, side: shares > 0 ? 'BUY' : 'SELL',
    shares: String(Math.abs(shares)), amount: String(amount), timestamp,
  } as unknown as Activity;
}
const no = position('12', 6, { totalSize: '10', realizedPnl: '.65', entryFeesUsdc: '.05', totalCostUsdc: '3.05' });
const yes = position('11', 4);
const another = position('21', 3);
const fills = [trade('12', 4, 2, 1), trade('12', 6, 3, 2), trade('12', -4, 2.8, 3),
  trade('11', 4, 2, 4), trade('21', 3, 1.5, 5)];
const orders = [
  { id: 'one', asset_id: '12', side: 'SELL', original_size: '3.5', size_matched: '1.5' },
  { id: 'two', asset_id: '11', side: 'SELL', original_size: '2', size_matched: '1' },
] as OpenOrder[];

test('prospective review warns on an opposing or exclusive hold without inventing incomplete event returns', async () => {
  const event = await sdk(true).fetchEvent({ id: '90' });
  const selected = projection.positionMarket(event, { conditionId: cid('1'), heldAsset: '11' })!;
  let held = [no, another];
  let activity = fills.filter(row => 'assetId' in row && row.assetId !== '11');
  let incomplete = false;
  const client = {
    account: { wallet: owner },
    listPositions: ({ status }: { status: string }) => ({
      firstPage: async () => ({ items: status === PositionStatus.Open ? held : [], hasMore: false }),
    }),
    listActivity: () => ({ firstPage: async () => ({ items: activity, hasMore: incomplete }) }),
  } as unknown as Parameters<typeof readBuyExposure>[0];
  const read = () => readBuyExposure(client, owner, event, selected.link);
  const combined = await read();
  assert(combined?.conflict);
  assert.deepEqual(combined.cases, [
    { label: 'Candidate 1', payout: 0, net: -3.85, wins: true },
    { label: 'Candidate 2', payout: 9, net: 5.15, wins: false },
  ]);
  incomplete = true;
  assert.deepEqual(await read(), { conflict: true, cases: null });
  incomplete = false;
  activity = activity.slice(1);
  assert.deepEqual(await read(), { conflict: true, cases: null });
  held = [another];
  assert.equal((await read())?.conflict, true);
  const independent = await sdk().fetchEvent({ id: '90' });
  assert.deepEqual(await readBuyExposure(client, owner, independent, selected.link), { conflict: false, cases: null });
  held = [position('12', 6, { wallet: other })];
  assert.equal(await read(), null);
  held = [];
  assert.deepEqual(await read(), { conflict: false, cases: [] });
});

test('Wallet routes the actual No asset and owner without using a defaulted outcome index or a cash-out action', () => {
  const held = mapSdkPosition(no);
  let opened = '';
  const rows = buildPolymarketPositionsTab({
    positions: [held], redeemablePositions: [], sellQuotes: {}, redeemingId: null, redeemError: null,
    actionsDisabled: false, polyClient: null, onCollect: async () => assert.fail(), onCashOut: () => assert.fail(),
    onOpenMarket: () => assert.fail(), onOpenPosition: row => { opened = row.asset; },
  }).positionRows;
  assert.equal(rows[0].actionLabel, 'Manage');
  rows[0].onActionPress?.();
  assert.equal(opened, '12');
  const route = links.ownedPositionHref(held);
  assert.deepEqual(route.params, target);
  assert.equal(links.parsePositionLink({ ...target, owner: undefined }), null);
  assert.equal(links.parsePositionLink({ ...target, heldAsset: ['11', '12'] }), null);
  assert.equal(links.parsePositionLink({ ...target, assetId: '11' }), 'inspection');
});

test('legacy indices need corroboration, the protocol picks V2 IDs and an unrelated holding is never selected', async () => {
  const event = await sdk().fetchEvent({ id: '90' });
  const selected = projection.positionMarket(event, { conditionId: cid('1'), outcomeIndex: 1 })!;
  assert.equal(selected.link.assetId, '12');
  assert.equal(projection.positionMarket(event, { ...target, heldAsset: '92' }), null);
  assert.equal(projection.positionMarket(event, { ...target, outcomeIndex: 0 }), null);
  assert.equal(projection.positionMarket(event, { ...target, slug: 'other' }), null);
  assert.equal(projection.owns(no, owner, selected, 1), true);
  assert.equal(projection.owns(yes, owner, selected, 1), false);
  assert.equal(projection.owns(no, other, selected), false);
  assert.equal(projection.owns(position('12', 2, { outcomeIndex: undefined }), owner, selected, 1), false);
  assert.equal(projection.owns(position('12', 2, { outcome: 'Yes' }), owner, selected), false);
});

test('settlement replaces the mark with both potential payouts and counts SDK fees exactly once', async () => {
  const selected = projection.positionMarket(await sdk().fetchEvent({ id: '90' }), target)!;
  const result = projection.exposure(selected, owner, [yes, no, another], [], fills, true)!;
  assert.equal(result.grouped, false);
  assert.equal(result.costs, 7);
  assert.equal(result.sales, 2.8);
  assert.equal(result.fees, .05);
  // 4 x 0.70 less 2.00 basis and 0.15 already attributed in realized P&L.
  assert.deepEqual(result.scenarios, [{ label: 'Yes', payout: 4, net: -.35 }, { label: 'No', payout: 6, net: 1.65 }]);
  assert.deepEqual(overview.sharesAvailable('12', '6', orders), { free: 4, locked: 2 });
  assert.equal(overview.sharesAvailable('12', '6', null), null);
  assert.equal(overview.sharesAvailable('12', '1', orders), null);
  assert.equal(projection.exposure(selected, owner, [yes, no], [], fills, false), null);
  assert.equal(projection.exposure(selected, owner, [yes, no], [], fills.slice(1), true), null);
  assert.equal(projection.exposure(selected, owner, [yes, no, no], [], fills, true), null);
});

test('a verified winner slate accounts for complementary No shares and excludes previous fully sold cycles', async () => {
  const selected = projection.positionMarket(await sdk(true).fetchEvent({ id: '90' }), target)!;
  const earlier = [trade('12', 7, 3, -2), trade('12', -7, 5, -1)];
  const result = projection.exposure(selected, owner, [no, another, yes], [], [...fills, ...earlier], true)!;
  assert.equal(result.costs, 8.5);
  assert.equal(result.sales, 2.8);
  assert.deepEqual(result.scenarios, [
    { label: 'Candidate 1', payout: 4, net: -1.85 },
    { label: 'Candidate 2', payout: 9, net: 3.15 },
  ]);
  const lifetime = position('12', 6, { totalSize: '17', realizedPnl: '2.65' });
  assert.equal(projection.exposure(selected, owner, [lifetime, another, yes], [], [...fills, ...earlier], true), null);
});

async function setup(example: Example = 'plain') {
  const state = {
    holdings: example === 'fast' ? [position('12', 6, { outcome: 'Down' })] : [yes, no, another],
    closed: [] as Position[], fills, more: false, bids: [{ price: .55, size: 4 }], orders,
    fail: false, pending: null as Promise<void> | null,
  };
  const secure = {
    account: { wallet: owner },
    listPositions: ({ status, eventId }: { status: string; eventId: string[] }) => ({
      firstPage: async () => {
        assert.equal(eventId[0], '90');
        const items = status === 'CLOSED' ? state.closed : state.holdings;
        if (state.pending) await state.pending;
        if (state.fail) throw Error('offline');
        return { items, hasMore: false };
      },
    }),
    listActivity: () => ({ firstPage: async () => ({ items: state.fills, hasMore: state.more }) }),
    placeOrder: () => assert.fail('navigation cannot place orders'),
  };
  const f = navigationFixture();
  const reads = f.load('position/readExposure.ts', {
    '@polymarket/client': { PositionStatus, PositionFilterType },
    '../accountOverview': overview,
    '../catalog/client': { client: sdk(false, example), protocolVersions: () => ['v1', 'v2'] },
    '../catalog/rounds': await import('./catalog/rounds'),
    '../catalog/model': model, '../orderbookQuote': quotes, './exposure': projection,
    '../catalog/reads': { fetchOrderbook: async (assetId: string) => ({
      assetId, conditionId: cid('1'), bids: state.bids, asks: [{ price: .6, size: 12 }],
    }) },
    '../polymarket.api': { fetchOpenOrders: async () => state.orders },
  });
  const read = () => reads.readExposure(secure, owner, target, new AbortController().signal);
  return { state, secure, read, reads, f };
}

test('missing liquidity, incomplete history, settlement and a sold position keep separate states', async () => {
  const h = await setup();
  const snapshot = await h.read();
  assert.equal(snapshot.position.holding.assetId, '12');
  assert.equal(snapshot.position.linked.length, 2);
  assert.equal(snapshot.position.exit, 2.2);
  h.state.bids = [{ price: .55, size: 1 }];
  h.state.more = true;
  const partial = await h.read();
  assert.equal(partial.position.exit, null);
  assert.equal(partial.position.net, null);
  assert.equal(partial.historyComplete, false);
  assert.equal(partial.position.holding.currentValue, no.currentValue);
  h.state.holdings = [position('12', 6, { status: 'REDEEMABLE', redeemable: true })];
  const winner = await h.read();
  assert.equal(winner.position.status, 'Ready to collect');
  assert.equal(winner.position.exit, null);
  h.state.holdings = [yes];
  h.state.closed = [position('12', 0, { status: 'CLOSED', realizedPnl: '1.1' })];
  const removed = await h.read();
  assert.equal(removed.position, null);
  assert.equal(removed.previous.assetId, '12');
  assert.equal(removed.history.length, 3);
  h.secure.account.wallet = other;
  assert.equal(await h.read(), null);
});

async function mount(t: TestContext, example: Example = 'plain') {
  const { state, secure, f, reads } = await setup(example);
  const routes: unknown[] = [];
  const drafts: { target: nav.PolymarketInspectionTarget; price: number }[] = [];
  f.router.push = href => { routes.push(href); };
  let wallet = owner;
  let refresh!: () => Promise<void>;
  let emit!: (event: unknown) => void;
  const { PositionOverview } = f.load('position/PositionOverview.tsx', {
    '../AccessDraftSheet': { useAccessDraft: () => (draft: typeof drafts[number]) => drafts.push(draft) },
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({ client: secure, tradingAddress: wallet }) },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: (load: () => Promise<void>) => {
      refresh = load;
      React.useEffect(() => { void load(); }, [load]);
    } },
    '../useDetailBack': { useDetailBack: () => f.router.back },
    '../usePolymarketUserStream': {
      isPolymarketTradeEvent, usePolymarketUserStream(_: unknown, receive: typeof emit) { emit = receive; },
    },
    '../polymarket.navigation': nav, './positionLink': links, './readExposure': reads, './exposure': projection,
  });
  const render = () => React.createElement(PositionOverview, { target, key: wallet });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(render()); });
  t.after(async () => { await act(() => tree.unmount()); });
  const visible = () => tree.root.findAllByType('Text' as never).map(node => node.props.children).flat().join('|');
  const press = (label: string) => tree.root.findByProps({ accessibilityLabel: label }).props.onPress();
  return {
    state, visible, routes, drafts, press, tree,
    emit: (event: unknown) => act(async () => emit(event)), refresh: () => refresh(),
    change: () => act(async () => { wallet = other; tree.update(render()); }),
  };
}

for (const example of ['fast', 'sports', 'restricted'] as const) {
  test(example + ' position stays inspection-only even with a live ask and no official round reference', async t => {
    const h = await mount(t, example);
    assert.match(h.visible(), /View only/);
    assert.doesNotMatch(h.visible(), /Add to pick/);
    await act(() => h.press('View market'));
    assert.deepEqual(h.routes, [nav.getPolymarketInspectionHref({
      rootEventId: '90', eventId: '90', marketId: '1', conditionId: cid('1'), assetId: '12', side: 'no', version: 'v2',
      ...(example === 'fast' ? { roundSlug: 'btc-updown-5m-123' } : {}),
    })]);
    assert.deepEqual(h.drafts, []);
  });
}

test('order changes invalidate free shares and bids immediately, including MATCHED without trade', async t => {
  const h = await mount(t);
  const add = h.tree.root.findByProps({ accessibilityLabel: 'Add to pick' }).props.onPress;
  assert.match(h.visible(), /Free shares\|4\|Locked for sale\|2/);
  let delayed!: () => void;
  h.state.pending = new Promise(resolve => { delayed = resolve; });
  await h.emit({ type: 'order', payload: { orderEventType: 'PLACEMENT' } });
  assert.match(h.visible(), /Free shares\|Unavailable\|Locked for sale\|Unavailable/);
  assert.doesNotMatch(h.visible(), /Free shares at current bids|Add to pick/);
  await act(() => add());
  assert.deepEqual(h.drafts, []);
  h.state.pending = null;
  h.state.orders = [{ ...orders[0], original_size: '5.5' }];
  await h.emit({ type: 'order', payload: { orderEventType: 'UPDATE' } });
  assert.match(h.visible(), /Free shares\|2\|Locked for sale\|4/);
  await act(async () => delayed());
  assert.match(h.visible(), /Free shares\|2\|Locked for sale\|4/);
  h.state.fail = true;
  await h.emit({ type: 'order', payload: { status: 'MATCHED' } });
  assert.match(h.visible(), /out of date/);
  assert.match(h.visible(), /Free shares\|Unavailable\|Locked for sale\|Unavailable/);
  assert.doesNotMatch(h.visible(), /Free shares at current bids|Add to pick/);
  h.state.fail = false;
  h.state.holdings = [yes];
  await h.emit({ type: 'trade' });
  assert.match(h.visible(), /No shares held on this side/);
});

test('mounted position refresh keeps stale context, restores exact navigation and clears data on owner change', async t => {
  const { state, visible, tree, routes, drafts, refresh, change, press } = await mount(t);
  assert.match(visible(), /Marked value/);
  assert.match(visible(), /Free shares at current bids/);
  const add = tree.root.findByProps({ accessibilityLabel: 'Add to pick' }).props.onPress;
  await act(() => add());
  assert.equal(drafts[0].target.assetId, no.assetId);
  assert.equal(drafts[0].price, .6);
  assert.deepEqual(routes, []);
  await act(() => press('View market'));
  assert.deepEqual(routes[0], nav.getPolymarketInspectionHref({
    rootEventId: '90', eventId: '90', marketId: '1', conditionId: cid('1'), assetId: '12', side: 'no', version: 'v2',
  }));
  state.fail = true;
  await act(async () => refresh());
  assert.match(visible(), /out of date/);
  assert.doesNotMatch(visible(), /Add to pick|Free shares at current bids/);
  await act(() => add());
  assert.equal(drafts.length, 1);
  state.fail = false;
  await act(async () => press('Retry loading position'));
  assert.match(visible(), /Add to pick/);
  state.holdings = [position('12', 6, { status: 'REDEEMABLE', redeemable: true })];
  await act(async () => refresh());
  assert.match(visible(), /Ready to collect/);
  assert.doesNotMatch(visible(), /Add to pick|Free shares at current bids/);
  await act(() => add());
  assert.equal(drafts.length, 1);
  state.holdings = [yes];
  await act(async () => refresh());
  assert.match(visible(), /No shares held on this side/);
  assert.match(visible(), /Sold 4 shares/);
  assert.doesNotMatch(visible(), /Add to pick|Manage position/);
  let finish!: () => void;
  state.holdings = [no];
  state.pending = new Promise(resolve => { finish = resolve; });
  let late!: Promise<void>;
  await act(async () => { late = refresh(); });
  await change();
  await act(async () => { finish(); await late; });
  assert.match(visible(), /unavailable for this account/);
  assert.doesNotMatch(visible(), /Election|History for this side|Sold 4 shares/);
});
