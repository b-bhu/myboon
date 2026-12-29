import assert from 'node:assert/strict';
import { inertDraft, setupDraft } from '../marketBuy.fixture';
import test, { type TestContext } from 'node:test';
import { createPublicClient, type SecureClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as inspection from '../inspection';
import { navigationFixture } from '../navigationSession.fixture';
import { mountedOdds } from './oddsAdapter.fixture';
import * as navigation from '../polymarket.navigation';
import * as positions from '../position/positionLink';
import * as quotes from '../orderbookQuote';
import { client } from './client';
import * as config from './config';
import * as lifecycle from './fastLifecycle';
import { fixedRound, roundQuote } from './fastLifecycle';
import * as rounds from './rounds';
import { emptyMarketState } from './stream';

const start = Date.parse('2026-12-27T12:00:00Z');
const end = start + 300_000;
const active = { active: true, closed: false };
const owner = '0x' + 'a'.repeat(40);
const conditionId = '0x' + 'b'.repeat(64);
const target = {
  eventId: '205', rootEventId: '205', marketId: '125',
  conditionId, side: 'yes', assetId: '301', version: 'v2', roundSlug: 'btc-updown-5m-1798372800',
} as const;
const link = { roundSlug: target.roundSlug, upId: '302', downId: '301', conditionId };
function raw(changes: object = {}, event: object = {}) {
  return {
    ...active, id: target.eventId, slug: link.roundSlug, title: 'Bitcoin Up or Down',
    startTime: new Date(start).toISOString(), endDate: new Date(end).toISOString(),
    series: [{ ...active, id: '10684', slug: 'btc-up-or-down-5m', recurrence: '5m' }],
    eventMetadata: { priceToBeat: 80000, finalPrice: 81000 },
    markets: [{
      ...active, id: target.marketId, conditionId, version: 'v2', acceptingOrders: true,
      positionIds: ['301', '302'], clobTokenIds: ['401', '402'], outcomes: ['Down', 'Up'],
      outcomePrices: ['0', '1'], description: 'Equal prices resolve to Up.',
      resolutionSource: 'https://data.chain.link/streams/btc-usd', ...changes,
    }], ...event,
  };
}
const nextEvent = raw({ id: '126', conditionId: '0x' + 'c'.repeat(64), positionIds: ['303', '304'] }, {
  id: '206', slug: 'btc-updown-5m-1798373100', startTime: new Date(end).toISOString(),
  endDate: new Date(end + 300_000).toISOString(),
});
const sdk = (event = raw()) => createPublicClient({ fetch: async () => Response.json(event) });
const read = (event = raw()) => sdk(event).fetchEvent({ id: event.id });
function stream() {
  const book = {
    lastPrice: null, spread: null, minOrderSize: 5, conditionId,
    bids: [{ price: .44, size: 20 }], asks: [{ price: .46, size: 20 }],
  };
  return {
    ...emptyMarketState(), status: 'live' as const, prices: { '301': .45, '302': .55 },
    books: {
      '301': { ...book, assetId: '301' },
      '302': { ...book, assetId: '302', bids: [{ price: .54, size: 20 }], asks: [{ price: .56, size: 20 }] },
    },
  };
}

test('SDK fixed selection uses both exact V2 IDs and needs official evidence despite terminal prices', async t => {
  const venue = sdk();
  const exact = (await inspection.inspectMarket(target, undefined, venue))!;
  const card = (await inspection.inspectRound(link, venue))!;
  const original = fixedRound(exact.fixedEvent!)!;
  assert.deepEqual(original.row.link, link);
  assert.deepEqual(fixedRound(card.fixedEvent!), original);
  assert.equal(exact.outcome, 'Down');
  assert.equal(original.target, 80000);
  assert.equal(original.final, null);
  assert.equal(original.row.result, undefined);
  assert.equal(await inspection.inspectRound({ ...link, downId: '401' }, venue), null);
  assert.equal(await inspection.inspectMarket({ ...target, side: 'no' }, undefined, venue), null);
  const controller = new AbortController();
  const mock = t.mock.method(client, 'fetchEvent', sdk(nextEvent).fetchEvent);
  await assert.rejects(lifecycle.refreshFixedRound(original, controller.signal), /Round changed/);
  mock.mock.mockImplementation(sdk(raw({ resolutionStatus: 'resolved', closed: true })).fetchEvent);
  const result = await lifecycle.refreshFixedRound(original, controller.signal);
  assert.equal(result.final, 81000);
  assert.equal(result.row.result, 'Up');
  assert.deepEqual(result.row.link, link);
});

test('a rollover lookup is series-scoped, explicitly presented and never uses a stale or ambiguous successor', async t => {
  const original = fixedRound(await read())!;
  let items: object[] = [raw(), nextEvent];
  const data = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.searchParams.get('series_id'), '10684');
    assert.equal(url.searchParams.get('end_date_min'), new Date(end).toISOString());
    return Response.json({ events: items });
  } });
  t.mock.method(client, 'listEvents', data.listEvents);
  const signal = new AbortController().signal;
  assert.equal((await lifecycle.findLiveRound(original, signal, end))?.link.upId, '304');
  items = [raw()];
  assert.equal(await lifecycle.findLiveRound(original, signal, end), null);
  items = [nextEvent, { ...nextEvent, id: '207' }];
  assert.equal(await lifecycle.findLiveRound(original, signal, end), null);
});

test('book, probability, target and spot remain separate through drift, expiry and outages', async () => {
  const original = fixedRound(await read())!;
  const trade = { t: start, p: 80023 };
  const market = stream();
  const current = roundQuote(original, market, '301', start, start, trade);
  assert.equal(current.price, .46);
  const empty = { ...market, books: { '301': { ...market.books['301'], tickSize: .01, asks: [] } } };
  assert.equal(roundQuote(original, empty, '301', start, start, trade).resting, true);
  assert.equal(roundQuote(original, { ...empty, status: 'degraded' }, '301', start, start, trade).resting, false);
  assert.equal(roundQuote(original, empty, '301', start, start, null).resting, false);
  assert.equal(current.probability, .45);
  assert.equal(current.current?.p, 80023);
  assert.equal(current.difference, null);
  const same = fixedRound(await read(raw({ resolutionSource: 'https://www.binance.com/en/trade/BTC_USDT' })))!;
  assert.equal(roundQuote(same, market, '301', start, start, trade).difference, 23);
  const missing = fixedRound(await read(raw({}, { eventMetadata: {} })))!;
  for (const quote of [
    roundQuote(missing, market, '301', start, start, trade),
    roundQuote(original, market, '301', start, null, trade),
    roundQuote(original, market, '301', start, start, null),
    roundQuote(original, market, '301', start + 32_000, start, { t: start + 32_000, p: 80030 }),
    roundQuote(original, market, '301', start + 16_000, start, trade),
    roundQuote(original, market, '301', start, start, { ...trade, t: start + 30_000 }),
  ]) {
    assert.equal(quote.price, null);
    assert.equal(quote.probability, .45);
    assert.equal(quote.book?.assetId, '301');
  }
  for (const quote of [
    roundQuote(original, market, '301', start - 1, start, trade),
    roundQuote(original, market, '301', end, end, { t: end, p: 81000 }),
    roundQuote(original, { ...market, status: 'degraded' }, '301', start, start, trade),
    roundQuote(original, { ...market, closed: ['302'] }, '301', start, start, trade),
    roundQuote(original, { ...market, books: { '301': market.books['302'] } }, '301', start, start, trade),
  ]) assert.equal(quote.book, null);
});

test('spot history reads only the selected window and never moves an after-end trade into it', async t => {
  const original = fixedRound(await read())!;
  const signal = new AbortController().signal;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    assert.equal(url.searchParams.get('symbol'), 'BTCUSDT');
    if (url.pathname.endsWith('/trades')) return Response.json([{ price: '80200', time: end }]);
    assert.equal(url.searchParams.get('startTime'), String(start));
    assert.equal(url.searchParams.get('endTime'), String(end - 1));
    return Response.json([start - 1, start, end - 1, end].map(t => [0, 0, 0, 0, '80100', 0, t]));
  });
  assert.equal(await lifecycle.fetchSpot(original, signal), null);
  assert.deepEqual(await lifecycle.fetchSpotHistory(original, signal, end + 20), [
    { t: start, p: 80100 }, { t: end - 1, p: 80100 },
  ]);
});

async function mount(t: TestContext, now: number, restricted = false, enabled = false) {
  const f = navigationFixture();
  const original = fixedRound(await read(raw({}, { restricted })))!;
  const next = fixedRound(await read(nextEvent))!;
  const resolved = fixedRound(await read(raw({ resolutionStatus: 'resolved', closed: true })))!;
  const timers = new Map<number, { run: () => void; at: number }>();
  let sequence = 0;
  const clock = {
    Date: class extends Date { static now() { return now; } },
    setTimeout: (run: () => void, delay: number) => {
      timers.set(++sequence, { run, at: now + delay });
      return sequence;
    },
    clearTimeout: (id: number) => timers.delete(id),
  };
  let appChange!: (state: string) => void;
  const hook = f.load('useFixedRound.ts', {
    'react-native': { AppState: {
      currentState: 'active', addEventListener: (_: string, cb: typeof appChange) => { appChange = cb; return { remove() {} }; },
    } },
  }, clock);
  const state = { referenceDown: false, spotDown: false, resolved: false, orders: 0, ordersDown: false,
    venue: 'restricted', access: 0,
    settled: false, delay: null as Promise<void> | null, actions: 0 };
  const forbidden = () => { state.actions++; };
  const wallet = {
    account: { wallet: owner }, sign: forbidden, setup: forbidden, placeOrder: forbidden, cancelOrder: forbidden,
    async *listOpenOrders(input: { market: string }) {
      assert.equal(input.market, conditionId);
      state.orders++;
      if (state.ordersDown) throw Error('orders unavailable');
      yield { items: state.settled ? [] : [
        { id: 'a', conditionId, assetId: '301', side: 'SELL', status: 'LIVE' },
        { id: 'b', conditionId, assetId: '303', side: 'BUY', status: 'OTHER' },
      ] };
    },
    async *listPositions() {
      yield { items: [
        { conditionId, assetId: '301', wallet: owner, outcomeIndex: 0, currentSize: '6' },
        { conditionId, assetId: '302', wallet: owner, outcomeIndex: 0, currentSize: '9' },
        { conditionId, assetId: '302', wallet: 'other', outcomeIndex: 1, currentSize: '7' },
      ] };
    },
  } as unknown as SecureClient;
  const setup = enabled ? setupDraft(f, 'Sheet', original.evidence, clock) : undefined;
  const draft = setup?.api ?? inertDraft(f, 'Sheet', clock);
  const screen = f.load('FixedRoundDetail.tsx', {
    './MarketRules': {
      useRuleEvidence: () => ({
        status: state.resolved ? 'Resolved' : 'Open', read: 'ready', allow: () => !state.resolved,
        winner: state.resolved ? 'Up' : undefined,
      }),
      MarketRules: () => React.createElement('Text', null, original.evidence.terms),
      TicketRules: 'TicketRules',
    },
    './useFixedRound': hook,
    './position/positionLink': positions,
    './accessReads': { readVenueAccess: async (secure: unknown, wallet: unknown) => {
      assert.equal(secure, null);
      assert.equal(wallet, null);
      state.access++;
      return { venue: state.venue, fresh: true };
    } },
    './catalog/config': config, './catalog/rounds': rounds, './orderbookQuote': quotes,
    './catalog/fastLifecycle': {
      ...lifecycle,
      refreshFixedRound: async () => {
        const response = state.resolved ? resolved : original;
        if (state.delay) await state.delay;
        if (state.referenceDown) throw Error('offline');
        return response;
      },
      fetchSpot: async () => {
        if (state.spotDown) throw Error('offline');
        return { p: 80023, t: now };
      },
      fetchSpotHistory: async () => [{ p: 80020, t: start }],
      findLiveRound: async () => next.row,
    },
    './inspection': {
      inspectRound: (l: inspection.RoundLink) => inspection.inspectRound(l, sdk()),
      inspectMarket: (pick: typeof target) => inspection.inspectMarket(pick, undefined, sdk(raw({}, { restricted }))),
    },
    './usePolymarketMarketStream': { usePolymarketMarketStream: (ids: string[]) => {
      assert.equal(ids.join(), '302,301');
      return f.screenFocused ? stream() : emptyMarketState();
    } },
    './components/OddsHistory': mountedOdds(f, async () => [
      { timeMs: start - 1, value: .7 }, { timeMs: start, value: .45 }, { timeMs: end, value: .6 },
    ], clock).component,
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({
      client: wallet, tradingAddress: setup ? setup.state.wallet : owner, enable: forbidden, connect: forbidden,
    }) },
    './components/CycleChart': { CycleChart: 'Underlying' },
    './AccessDraftSheet': draft,
    './components/OrderbookView': { OrderbookView: 'Book' },
  }, clock);
  const { PolymarketInspectionScreen } = f.load('PolymarketInspectionScreen.tsx', {
    './AccessDraftSheet': draft,
    './FixedRoundDetail': screen, './inspection': inspection, './polymarket.navigation': navigation,
    './MatchBrowser': { MatchBrowser: 'MatchBrowser' },
    './navigationSession': { isPolymarketPreviewEnabled: () => true },
    './BinaryQuestion': { BinaryQuestion: 'Binary' },
    './catalog/details': {}, './components/EventOutcomeLadder': { GroupedOutcomeLadder: 'Ladder' },
    '@/components/AppProfileButton': { AppProfileButton: 'Profile' },
  }, clock);
  const routes: unknown[] = [];
  f.router.push = value => { routes.push(JSON.parse(JSON.stringify(value))); };
  let tree!: ReactTestRenderer;
  const element = () => React.createElement(PolymarketInspectionScreen, { params: target });
  await act(async () => { tree = create(element()); });
  t.after(async () => {
    await act(async () => tree.unmount());
    assert.equal(state.actions, 0);
    assert.equal(timers.size, 0);
  });
  const text = () => tree.root.findAllByType('Text' as never).map(node => node.props.children).flat().join('|');
  const press = (label: string) => act(async () => tree.root.findByProps({ accessibilityLabel: label }).props.onPress());
  const advance = (at: number) => act(async () => {
    now = at;
    for (const [id, timer] of [...timers]) if (timer.at <= now && timers.delete(id)) timer.run();
  });
  return {
    state, tree, routes, text, press, advance, next, setup: setup?.state,
    update: (focused = true) => act(async () => {
      if (setup?.state.wallet && !f.wallet) f.wallet = '0x' + '1'.repeat(40);
      f.screenFocused = focused;
      tree.update(element());
    }),
    app: (status: string) => act(async () => appChange(status)),
    sheets: () => tree.root.findAllByType('Sheet' as never),
  };
}

test('signed-in provisioning and credited Wallet return keep only the exact live Down window', async t => {
  const h = await mount(t, start, false, true);
  const state = h.setup!;
  state.user = 'email';
  await h.update();
  await h.press('Buy Down 46¢');
  const ticket = () => h.sheets()[0].props;
  await act(async () => ticket().onAmountChange('3'));
  assert.equal(ticket().access.label, 'Connect wallet');
  await act(async () => ticket().access.onPress());
  await h.update();
  assert.equal(ticket().access.label, 'Enable trading');
  await act(async () => ticket().access.onPress());
  await h.update();
  assert.equal(state.setup, 1);
  assert.match(h.text(), /Down   6 shares/);
  assert.equal(ticket().access.label, 'Add funds');
  await act(async () => ticket().access.onPress());
  await h.update(false);
  assert.equal(ticket().visible, false);
  assert.equal(ticket().selectedDepth.book, null);
  const reads = state.reads;
  let ready!: () => void;
  h.state.delay = new Promise<void>(resolve => { ready = resolve; });
  state.funds = 4;
  await h.update();
  assert.equal(ticket().access.confirm, undefined);
  assert.equal(ticket().selectedDepth.book, null);
  await act(async () => ready());
  assert.ok(state.reads > reads);
  assert.equal(ticket().amount, '3');
  assert.equal(ticket().buy.target.assetId, '301');
  assert.equal(ticket().buy.target.roundSlug, target.roundSlug);
  assert.equal(ticket().buy.target.side, 'yes', 'Down is first on this market');
  assert.equal(typeof ticket().access.confirm, 'function');
  state.wallet = '0x' + '2'.repeat(40);
  await h.update();
  assert.equal(h.sheets().length, 0);
  assert.doesNotMatch(h.text(), /Down   6 shares/);
});

test('Wallet return after rollover cannot revive the previous round', async t => {
  const h = await mount(t, start, false, true);
  Object.assign(h.setup!, { user: 'owner', wallet: owner });
  await h.update();
  await h.press('Buy Down 46¢');
  const ticket = () => h.sheets()[0].props;
  await act(async () => ticket().onAmountChange('3'));
  assert.equal(ticket().access.label, 'Add funds');
  await act(async () => ticket().access.onPress());
  await h.update(false);
  await h.advance(end);
  h.setup!.funds = 5;
  await h.update();
  assert.equal(h.sheets().length, 0);
});

test('a deliberate exact price tap alone opens an inert sheet and no setup, sign, submit or credit is possible', async t => {
  const h = await mount(t, start - 1);
  assert.match(h.text(), /Starts in/);
  assert.equal(h.sheets().length, 0);
  await h.advance(start + 100);
  assert.match(h.text(), /2026-12-27 12:00 – 12:05 UTC/);
  assert.equal(h.tree.root.findByType('Underlying' as never).props.targetPrice, null);
  await h.press('Odds');
  assert.equal(h.tree.root.findByType('OddsChart' as never).props.series.data.length, 1);
  await h.press('Order book');
  assert.equal(h.tree.root.findByType('Book' as never).props.book.assetId, '301');
  await h.press('How this round settles');
  assert.match(h.text(), /Equal prices resolve to Up/);
  assert.equal(h.sheets().length, 0);
  await h.press('Buy Down 46¢');
  const sheet = h.sheets()[0];
  assert.equal(sheet.props.pickLabel, 'Down');
  assert.equal(sheet.props.guardrail.blocking, true);
  assert.equal(sheet.props.access.onPress, undefined);
  assert.equal(sheet.props.selectedDepth.assetId, '301');
  await act(async () => { sheet.props.onAmountChange('2'); sheet.props.onConfirm(); });
  assert.equal(h.sheets()[0].props.amount, '2');
  await act(async () => sheet.props.onClose());
  await h.press('Inspect Up');
  await h.press('Price');
  await h.press('Buy Up 56¢');
  assert.equal(h.sheets()[0].props.pickLabel, 'Up');
  await h.app('background');
  assert.equal(h.sheets().length, 0);
  await h.app('active');
  assert.equal(h.sheets().length, 0);
  assert.equal(h.routes.length, 0);
});

test('spot outage blocks entry without disabling the exact book, history and position', async t => {
  const h = await mount(t, start);
  assert.equal(h.state.access, 0);
  await h.press('Buy Down 46¢');
  h.state.spotDown = true;
  await h.advance(start + 5000);
  assert.equal(h.sheets().length, 0);
  assert.match(h.text(), /Spot feed unavailable/);
  assert.match(h.text(), /Entry paused/);
  h.state.spotDown = false;
  await h.press('Refresh spot');
  assert.match(h.text(), /Buy Down/);
  h.state.referenceDown = true;
  await h.advance(start + 16_000);
  await h.press('Order book');
  assert.match(h.text(), /Entry paused/);
  assert.equal(h.tree.root.findByType('Book' as never).props.book.assetId, '301');
  await h.press('Down   6 shares');
  assert.deepEqual(h.routes, [{ pathname: '/markets/polymarket/position/[conditionId]',
    params: { conditionId, heldAsset: '301', owner } }]);
});

test('regional check is public, fresh and independent of book, open-order and position reads', async t => {
  const h = await mount(t, start, true);
  assert.equal(h.state.access, 1);
  assert.match(h.text(), /unavailable in this region/);
  assert.match(h.text(), /Entry paused/);
  await h.press('Order book');
  assert.equal(h.tree.root.findByType('Book' as never).props.book.assetId, '301');
  h.state.venue = 'open';
  await h.press('Check availability');
  await h.press('Buy Down 46¢');
  assert.equal(h.sheets().length, 1);
  h.state.venue = 'unknown';
  h.state.ordersDown = true;
  await h.advance(start + 31_000);
  assert.equal(h.sheets().length, 0);
  assert.match(h.text(), /Entry paused/);
  assert.match(h.text(), /Retry orders/);
  assert.match(h.text(), /Down   6 shares/);
  h.state.ordersDown = false;
  await h.press('Retry orders');
  assert.doesNotMatch(h.text(), /Retry orders/);
});

test('final tick and failed reference recheck retain old account links and require deliberate rollover', async t => {
  const h = await mount(t, end - 1);
  assert.match(h.text(), /00:01 left/);
  await h.press('Buy Down 46¢');
  assert.doesNotMatch(h.text(), /OTHER|9 shares|7 shares/);
  h.state.referenceDown = true;
  await h.advance(end);
  assert.equal(h.sheets().length, 0);
  assert.match(h.text(), /Awaiting result/);
  assert.match(h.text(), /Down   6 shares/);
  assert.match(h.text(), /Couldn’t refresh this round/);
  assert.ok(h.state.orders >= 2);
  assert.doesNotMatch(h.text(), /Buy Down|won|81,000/);
  assert.deepEqual(h.routes, []);
  await h.advance(end - 5000);
  await h.app('background');
  await h.app('active');
  assert.match(h.text(), /Awaiting result/);
  assert.doesNotMatch(h.text(), /Open live round/);
  await h.advance(end + 1);
  h.state.referenceDown = false;
  h.state.resolved = true;
  await h.press('Refresh round');
  assert.match(h.text(), /Up won/);
  assert.match(h.text(), /81,000/);
  await h.press('Open live round');
  assert.deepEqual(h.routes, [{ pathname: '/markets/polymarket/updown', params: h.next.row.link }]);
});

test('foreground after expiry ignores the earlier delayed live response and reconciles orders', async t => {
  const h = await mount(t, start);
  let release!: () => void;
  h.state.delay = new Promise(resolve => { release = resolve; });
  await h.advance(start + 16_000);
  await h.app('background');
  h.state.delay = null;
  h.state.settled = true;
  h.state.resolved = true;
  await h.advance(end + 10);
  await h.app('active');
  assert.match(h.text(), /Up won/);
  assert.doesNotMatch(h.text(), /SELL|Buy Down/);
  await act(async () => release());
  assert.match(h.text(), /Up won/);
  assert.doesNotMatch(h.text(), /Buy Down/);
});
