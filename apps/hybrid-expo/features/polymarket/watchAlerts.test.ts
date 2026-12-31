import assert from 'node:assert/strict';
import { ReadableStream, type ReadableStreamDefaultController } from 'node:stream/web';
import test, { type TestContext } from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { createPublicClient, type CryptoPriceEvent, type CryptoTwapPriceEvent, type SecureClient } from '@polymarket/client';
import { client } from './catalog/client';
import { readFixture } from './catalog/matchBrowser';
import { binarySelection } from './catalog/selection';
import { emptyMarketState, type MarketState } from './catalog/stream';
import { navigationFixture } from './navigationSession.fixture';
import * as alerts from './watchAlerts';
import * as feeds from './watchAlertFeeds';
import { monitorAlerts } from './watchAlertMonitor';
import * as watch from './watchlistState';

const start = Date.parse('2026-12-27T12:00:00Z');
const now = start + 60_000;
const end = start + 300_000;
const condition = '0x' + 'a'.repeat(64);
const side: alerts.AlertSubject = {
  title: 'Question', question: 'Will it happen?', label: 'No',
  target: { marketId: '91', rootEventId: '90', eventId: '90', conditionId: condition, version: 'v2',
    assetId: '101', side: 'yes' }, // SDK slot zero is No
};
const other: alerts.AlertSubject = { ...side, label: 'Yes', target: { ...side.target, assetId: '102', side: 'no' } };
const fast: alerts.AlertSubject = { ...side, label: 'Down',
  target: { ...side.target, roundSlug: 'btc-updown-5m-1798372800' } };
const sample: alerts.Reading = { ...side, kind: 'probability', value: 35, checked: now, time: now, cutoff: end };
const save = watch.saveOptions({ ...side, category: 'Other', probability: .35 }, now)[1];
const time = (t: TestContext) => t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now });
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function storage() {
  const data = new Map<string, string>();
  return {
    data, fail: false,
    async getItem(key: string) { return data.get(key) ?? null; },
    async setItem(key: string, value: string) {
      if (this.fail) throw Error('Disk full');
      data.set(key, value);
    },
  };
}

async function fixture(round = false, market: object = {}, changes: object = {}) {
  const active = { active: true, closed: false };
  const sdk = createPublicClient({ fetch: async () => Response.json({
    ...active, id: '90', title: side.title, slug: round ? fast.target.roundSlug : 'will-it',
    startTime: new Date(start).toISOString(), endDate: new Date(end).toISOString(),
    ...(round ? { series: [{ ...active, id: '10684', slug: 'btc-up-or-down-5m', recurrence: '5m' }],
      eventMetadata: { priceToBeat: 80_000 } } : {}),
    markets: [{
      ...active, acceptingOrders: true, id: '91', version: 'v2', conditionId: condition, question: side.question,
      outcomes: round ? ['Down', 'Up'] : ['No', 'Yes'], positionIds: ['101', '102'], clobTokenIds: ['201', '202'],
      ...(round ? { resolutionSource: 'https://data.chain.link/streams/btc-usd' } : {}), ...market,
    }], ...changes,
  }) });
  return sdk.fetchEvent({ id: '90' });
}

function stream(at: number, asset = '101', p = .35): MarketState {
  return { ...emptyMarketState(), status: 'live', prices: { [asset]: p }, priceTimes: { [asset]: at },
    books: { [asset]: { assetId: asset, conditionId: condition, bids: [], asks: [],
      minOrderSize: null, spread: null, lastPrice: null } } };
}

test('SDK outcome identity, time, close and stream status are required before setting an alert', async t => {
  time(t);
  const event = await fixture();
  const contract = feeds.alertContract(side, event, event, now);
  assert.deepEqual(contract.sides, [side, other]);
  const read = (state: MarketState, at = now) =>
    feeds.probability({ subject: side, kind: 'probability', contract }, state, now - 30_000, at);
  assert.deepEqual(read(stream(now)), { ...sample, round: undefined });
  assert.equal(read(stream(now, '102')), null);
  assert.equal(read(stream(now, '201')), null);
  assert.equal(read(stream(now - 15_001)), null);
  assert.equal(read(stream(now + 1)), null);
  assert.equal(read(stream(end), end), null);
  assert.equal(read({ ...stream(now), priceTimes: {} }), null);
  assert.equal(read({ ...stream(now), closed: ['101'] }), null);
  assert.equal(read({ ...stream(now), status: 'degraded' }), null);
  const stale = stream(now);
  stale.books['101'].stale = true;
  assert.equal(read(stale), null, 'a live connection cannot revive a stale book');
  const wrong = stream(now);
  wrong.books['101'].conditionId = '0x' + 'b'.repeat(64);
  assert.equal(read(wrong), null);
  assert.throws(() => feeds.alertContract({ ...side, label: 'Yes' }, event, event, now));
  assert.throws(() => feeds.alertContract({ ...side, target: { ...side.target, version: 'v1' } }, event, event, now));
  assert.throws(() => feeds.alertContract(side, event, { ...event, id: '91' as typeof event.id }, now));
  for (const raw of ['', '0', '100', '1.2', '50.0', '-2', '35', '2e1', '0x10', 'NaN']) {
    assert.throws(() => alerts.reviewAlert(raw, sample, undefined, now), raw);
  }
  assert.deepEqual(alerts.reviewAlert('1', sample, undefined, now), { above: false, level: 1 });
  assert.deepEqual(alerts.reviewAlert('99', sample, undefined, now), { above: true, level: 99 });
  assert.throws(() => alerts.reviewAlert('71', null, undefined, now), /fresh/);
  assert.throws(() => alerts.reviewAlert('71', sample, undefined, now + 15_001), /fresh/);
});

test('Liverpool detail saves the exact Under 2.5 child and delivers its reminder and threshold', async t => {
  time(t);
  const store = storage();
  const active = { active: true, closed: false };
  const line = { ...active, version: 'v2', acceptingOrders: true, endDate: new Date(end).toISOString() };
  const root = { ...active, id: '10', title: 'Liverpool vs Everton', slug: 'epl-liv-eve',
    startTime: new Date(start).toISOString(),
    markets: [{ ...line, id: '12', sportsMarketType: 'moneyline', groupItemTitle: 'Draw',
      question: 'Will the match end in a draw?', outcomes: ['Yes', 'No'], positionIds: ['121', '122'],
      conditionId: '0x' + 'b'.repeat(64) }] };
  const totals = { ...active, id: '20', parentEventId: 10, slug: 'match-goals', title: 'Match goals',
    markets: [{ ...line, id: '21', sportsMarketType: 'soccer_totals', question: 'Match total 2.5',
      groupItemTitle: 'Match total 2.5', line: 2.5, outcomes: ['Over', 'Under'],
      positionIds: ['101', '102'], conditionId: condition }] };
  const venue = createPublicClient({ fetch: async input => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    if (path === '/events/keyset') return Response.json({ events: [totals] });
    if (path === '/events/20') return Response.json(totals);
    assert.equal(path, '/events/10');
    return Response.json(root);
  } });
  const match = (await readFixture({ id: root.id }, undefined, venue))!;
  const { detail, label } = match.lines.find(row => row.id === '21')!;
  const draw = match.lines.find(row => row.id === '12')!.detail.outcomes[0];
  const drawContract = feeds.alertContract({ ...side, label: draw.label, target: draw.target! },
    match.family.root, match.family.root, now);
  assert.equal(drawContract.sides[0].label, 'Draw Yes');
  const f = navigationFixture();
  const saving = f.load('WatchSave.tsx', {
    '@react-native-async-storage/async-storage': store, './watchlistState': watch,
    '@/components/ui/ActionTray': f.load('../../components/ui/ActionTray/index.tsx'),
    '@/features/wallet/components/ConnectionSheet': { ConnectionSheet: () => null },
    '@/features/wallet/components/useConnectionSheet': { useConnectionSheet: () => ({}) },
  }, { Date }) as typeof import('./WatchSave');
  const { BinaryQuestion } = f.load('BinaryQuestion.tsx', {
    './WatchSave': saving, './catalog/selection': { binarySelection }, '@/lib/format': { formatUsdCompact: String },
    './usePolymarketMarketStream': { usePolymarketMarketStream: () => stream(now, '102') },
    './components/OrderbookView': {}, './components/OrderComposerSheet': {}, './orderbookQuote': {},
    './components/OddsHistory': { OddsHistory: () => null },
  }, { Date }) as typeof import('./BinaryQuestion');
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(React.createElement(saving.WatchSaveScope, { walletKey: 'A' },
      React.createElement(BinaryQuestion, { detail, attempt: 0, read: 'ready', retry() {},
        row: { label, selected: true, onInspect() {} } })));
  });
  t.after(async () => { await act(async () => tree.unmount()); });
  const press = (name: string) => act(async () => {
    const button = tree.root.findAll(n => typeof n.type === 'string' && n.props.accessibilityLabel === name).at(-1);
    assert.ok(button?.props.onPress && !button.props.disabled, name);
    button.props.onPress();
  });
  await press('Inspect Under 2.5');
  await press('Save to Watchlist');
  await press('Save Under 2.5');
  const [save] = await watch.loadWatchlist(store, 'A');
  assert(save.kind === 'outcome');
  assert.equal(save.label, 'Under 2.5');
  assert.equal(save.target.eventId, '20');
  assert.equal(save.target.assetId, '102');
  t.mock.method(client, 'fetchEvent', venue.fetchEvent);
  const read = (label: string) => feeds.readAlertContract({ ...save, label }, new AbortController().signal);
  const contract = await read(save.label);
  assert.equal((await read('Under')).sides[1].label, 'Under');
  await assert.rejects(read('Under 3.5'), /Outcome changed/);
  await assert.rejects(read('Over 2.5'), /Outcome changed/);
  const reading = feeds.probability({ contract, subject: save, kind: 'probability' }, stream(now, '102'), now, now);
  assert.ok(reading);
  await alerts.saveAlert(store, 'A', '50', reading, { above: true });
  await alerts.setClosingAlerts(store, 'A', true);
  let send!: () => void;
  const stop = monitorAlerts(store, 'A', null, {
    read: feeds.readAlertContract,
    watch: ([input], _, report) => {
      send = () => report(input, feeds.probability(input, stream(Date.now(), '102', .51), now, Date.now()));
      return () => {};
    },
  });
  t.after(stop);
  await flush();
  t.mock.timers.tick(250);
  send();
  await flush();
  const { events } = await alerts.loadAlerts(store, 'A');
  assert.deepEqual(events.map(e => e.kind), ['alert', 'closing']);
  for (const event of events) {
    assert.equal(event.label, 'Under 2.5');
    assert.deepEqual(event.target, save.target);
  }
});

test('the foreground observer receives a 49 to 51 to 49 crossing inside one display frame', async t => {
  time(t);
  const store = storage();
  const event = await fixture();
  t.mock.method(client, 'fetchEvent', async () => event);
  t.mock.method(client, 'fetchOrderBooks', async () => []);
  let socket!: ReadableStreamDefaultController<unknown>;
  t.mock.method(client, 'subscribe', async () => {
    const source = new ReadableStream({ start: controller => { socket = controller; } });
    return { [Symbol.asyncIterator]: () => source.values(), close: async () => {} };
  });
  await alerts.saveAlert(store, 'A', '50', { ...sample, value: 49 }, { above: true });
  const stop = monitorAlerts(store, 'A', null);
  t.after(stop);
  await flush();
  t.mock.timers.tick(25);
  const sequence = (value: number) => ({ epoch: 'a', value });
  const price = (value: number, size: string) => ({
    type: 'price_change', payload: { conditionId: condition, timestamp: now + value, priceChanges: [{
      assetId: '101', sequence: sequence(value), price: '0.48', size, side: 'BUY',
    }] },
  });
  socket.enqueue({ type: 'book', payload: { assetId: '101', conditionId: condition, timestamp: now + 1,
    sequence: sequence(1), bids: [{ price: '0.44', size: '4' }], asks: [{ price: '0.54', size: '8' }] } });
  socket.enqueue(price(2, '6'));
  socket.enqueue(price(3, '0'));
  await flush();
  const { events } = await alerts.loadAlerts(store, 'A');
  assert.equal(events.length, 1);
  assert(events[0].kind === 'alert');
  assert.equal(events[0].value, 51);
  assert.equal(events[0].quoteTime, now + 2);
});

test('a paused, failed, or superseded contract stops its quote as soon as that read returns, even with a slow sibling', async t => {
  time(t);
  const event = await fixture();
  const contract = feeds.alertContract(side, event, event, now);
  const sibling = { ...sample, target: { ...sample.target, marketId: '92', assetId: '103' } };
  for (const result of ['paused', 'failed', 'changed']) {
    const store = storage();
    const at = Date.now();
    await alerts.saveAlert(store, 'A', '50', { ...sample, checked: at, time: at }, { above: true });
    await alerts.saveAlert(store, 'A', '50', { ...sibling, checked: at, time: at }, { above: true });
    let release!: (contract: feeds.AlertContract) => void;
    let publish!: () => void;
    let refreshed = false;
    const stop = monitorAlerts(store, 'A', null, {
      read: async subject => {
        const next = { ...contract, checked: Date.now(), sides: [subject] };
        if (Date.now() === at) return next;
        if (subject.target.marketId === '92') return new Promise(resolve => { release = resolve; });
        refreshed = true;
        if (result === 'failed') throw Error('unavailable');
        if (result === 'paused') return { ...next, status: 'paused' };
        return { ...next, round: { asset: 'BTC', seriesId: 7, source: 'chainlink', start, end, reference: 90_000 } };
      },
      watch: (inputs, _, report) => {
        const input = inputs.find(row => row.subject.target.marketId === '91')!;
        publish = () => report(input, { ...sample, time: Date.now(), checked: at, value: 52 });
        return () => {};
      },
    });
    await flush();
    t.mock.timers.tick(15_000);
    await flush();
    assert.ok(refreshed);
    assert.ok(release);
    publish();
    await flush();
    assert.equal((await alerts.loadAlerts(store, 'A')).events.length, 0, result);
    stop();
    release(contract);
  }
});

test('a replacement reviews the exact opposite side, does not follow a save, and hits once on equality', async t => {
  time(t);
  const store = storage();
  await assert.rejects(alerts.loadAlerts(store, ''));
  await watch.changeWatchlist(store, 'A', save, 'save');
  await alerts.saveAlert(store, 'A', '40', sample, { above: true });
  const [old] = (await alerts.loadAlerts(store, 'a')).alerts;
  assert.throws(() => alerts.reviewAlert('40', sample, old, now), /already/);
  const yes = { ...sample, ...other, value: 65 };
  await assert.rejects(alerts.saveAlert(store, 'A', '60', yes, { above: false }), /changed/);
  await assert.rejects(alerts.saveAlert(store, 'A', '60', yes, { above: true, replace: old.id }), /direction/);
  store.fail = true;
  await assert.rejects(alerts.saveAlert(store, 'A', '60', yes, { above: false, replace: old.id }));
  store.fail = false;
  assert.deepEqual((await alerts.loadAlerts(store, 'A')).alerts, [old]);
  await alerts.saveAlert(store, 'A', '60', yes, { above: false, replace: old.id });
  await watch.changeWatchlist(store, 'A', save, 'remove');
  const ledger = await alerts.loadAlerts(store, 'A');
  const [live] = ledger.alerts;
  assert.equal(ledger.alerts.length, 1);
  assert.notEqual(old.id, live.id);
  assert.deepEqual(live.target, other.target);
  assert.equal(await alerts.recordObservation(store, 'A', old, { ...sample, time: now + 1, value: 55 }, now, now + 1), false);
  const reached = { ...yes, value: 60, time: now + 10 };
  const observe = (event: alerts.Reading) => alerts.recordObservation(store, 'A', live, event, now + 5, now + 12);
  assert.equal(await observe({ ...reached, ...side }), false);
  assert.equal(await observe({ ...reached, time: now + 4 }), false, 'gap');
  assert.equal(await observe({ ...reached, value: 60.1 }), false);
  assert.deepEqual(await Promise.all([observe(reached), observe({ ...reached, value: 59 })]), [true, false]);
  await alerts.removeAlert(store, 'A', live.id);
  const restored = await alerts.loadAlerts(store, 'A');
  assert.equal(restored.alerts.length, 0);
  assert.equal(restored.events.length, 1);
  const [item] = restored.events;
  assert(item.kind === 'alert');
  assert.equal(item.value, 60);
  assert.equal(item.at, now + 12);
  assert.equal(item.quoteTime, now + 10);
  assert.deepEqual(item.alert, live);
  assert.equal((await alerts.loadAlerts(store, 'B')).events.length, 0);
});

test('price precision, underlying source and fixed reference survive gaps without history or rollover', async t => {
  time(t);
  const event = await fixture(true);
  const contract = feeds.alertContract(fast, event, event, now);
  const input: feeds.Input = { subject: fast, kind: 'price', contract };
  const tick = (payload: object = {}, type = 'update') => feeds.chainlinkPrice(input, {
    type, topic: 'prices.crypto', payload: { source: 'chainlink', symbol: 'btcusd', value: '80000.22', timestamp: now, ...payload },
  } as CryptoPriceEvent, now - 10, now);
  const price = tick()!;
  assert.equal(price.value, 80000.22);
  assert.equal(tick({ source: 'binance' }), null);
  assert.equal(tick({ isCarriedForward: true }), null);
  assert.equal(tick({ symbol: 'ethusd' }), null);
  assert.equal(tick({ timestamp: now - 15_001 }), null);
  assert.equal(tick({ timestamp: now - 2_000 })!.value, 80000.22);
  assert.equal(tick({}, 'subscribe'), null);
  const unavailable = await fixture(true, {}, { eventMetadata: {} });
  input.contract = feeds.alertContract(fast, unavailable, unavailable, now);
  assert.equal(tick(), null);
  const mismatch = await fixture(true, { resolutionSource: 'https://data.chain.link/streams/eth-usd' });
  input.contract = feeds.alertContract(fast, mismatch, mismatch, now);
  assert.equal(tick(), null);
  const binance = await fixture(true, { resolutionSource: 'https://www.binance.com/en/trade/BTC_USDT' });
  assert.equal(feeds.alertContract(fast, binance, binance, now).round?.source, 'binance');
  for (const raw of ['0', '-8', '80.123', '80000.22', '1e3']) assert.throws(() => alerts.reviewAlert(raw, price, undefined, now));
  const xrp = { ...price, round: { ...price.round!, asset: 'XRP' as const } };
  assert.equal(alerts.reviewAlert('1.0123', xrp, undefined, now).level, 1.0123);
  assert.throws(() => alerts.reviewAlert('1.01234', xrp, undefined, now));
  const store = storage();
  await alerts.saveAlert(store, 'wallet', '80001.25', price, { above: true });
  const [alert] = (await alerts.loadAlerts(store, 'wallet')).alerts;
  const next = { ...price, time: now + 500, value: 80001.38 };
  const deliver = (reading: alerts.Reading, at = now + 501) =>
    alerts.recordObservation(store, 'wallet', alert, reading, now, at);
  assert.equal(await deliver({ ...next, round: { ...next.round!, reference: 81_000 } }), false);
  assert.equal(await deliver({ ...next, target: { ...fast.target, roundSlug: 'btc-updown-5m-next' } }), false);
  assert.equal(await deliver({ ...next, checked: end, time: end }, end), false);
  assert.equal(await deliver(next), true);
  assert.equal(await deliver(next), false);
});

test('one secure stream ignores carried-forward, swapped and out-of-order prices even inside the freshness window', async t => {
  time(t);
  const event = await fixture(true);
  const contract = feeds.alertContract(fast, event, event, now);
  const input: feeds.Input = { subject: fast, contract, kind: 'price' };
  const received: number[] = [];
  let close = 0;
  let requests = 0;
  const secure = {
    async subscribe(rows: { symbols: string[]; onSubscribed: () => void }[]) {
      requests++;
      assert.deepEqual(rows[0].symbols, ['btcusd']);
      rows[0].onSubscribed();
      return {
        close: async () => { close++; },
        async *[Symbol.asyncIterator]() {
          t.mock.timers.tick(30);
          const tick = { symbol: 'btcusd', source: 'chainlink', value: '75', timestamp: now + 30 };
          for (const patch of [{}, { value: '120', timestamp: now + 15 }, { value: '110', source: 'binance' },
            { value: '105', isCarriedForward: true }]) {
            yield { type: 'update', topic: 'prices.crypto', payload: { ...tick, ...patch } };
          }
        },
      };
    },
  } as unknown as SecureClient;
  const stop = feeds.watchAlertQuotes([input], secure, (_, price) => { if (price) received.push(price.value); });
  await flush();
  stop();
  assert.equal(requests, 1);
  assert.deepEqual(received, [75]);
  assert.equal(close, 1);
});

test('closing reminders require an opted-in exact save, a verified last hour and an open non-fast contract', async t => {
  time(t);
  const store = storage();
  for (const cutoff of [null, now, now - 1, now + 3_600_001]) assert.equal(alerts.closingEvent(side, cutoff, now), null);
  assert.equal(alerts.closingEvent(fast, end, now), null);
  const event = alerts.closingEvent(side, now + 3_600_000, now)!;
  assert.equal(await alerts.deliverClosing(store, 'wallet', event), false);
  await alerts.setClosingAlerts(store, 'wallet', true);
  const opened = await fixture();
  const shut = await fixture(false, { closed: true });
  let contract = feeds.alertContract(side, opened, opened, now);
  const startSession = () => monitorAlerts(store, 'wallet', null, {
    read: async () => contract, watch: () => { throw Error('Closing reminders do not subscribe'); },
  });
  let stop = startSession();
  await flush();
  stop();
  assert.equal((await alerts.loadAlerts(store, 'wallet')).events.length, 0);
  await watch.changeWatchlist(store, 'wallet', save, 'save');
  contract = feeds.alertContract(side, shut, shut, now);
  stop = startSession();
  await flush();
  assert.equal((await alerts.loadAlerts(store, 'wallet')).events.length, 0);
  contract = feeds.alertContract(side, opened, opened, now);
  t.mock.timers.tick(15_000);
  await flush();
  stop();
  stop = startSession();
  await flush();
  stop();
  assert.deepEqual((await alerts.loadAlerts(store, 'wallet')).events, [alerts.closingEvent(side, end, now + 15_000)]);
  await alerts.setClosingAlerts(store, 'wallet', false);
  assert.equal((await alerts.loadAlerts(store, 'wallet')).events.length, 1);
});

test('foreground monitor discards late reads, rejects replays and persists the first fresh quote after resume', async t => {
  time(t);
  const store = storage();
  await alerts.saveAlert(store, 'A', '50', sample, { above: true });
  const market = await fixture();
  let slow!: (data: feeds.AlertContract) => void;
  let count = 0;
  const late = monitorAlerts(store, 'A', null, {
    read: () => new Promise(resolve => { slow = resolve; }), watch: () => { count++; return () => {}; },
  });
  await flush();
  late();
  slow(feeds.alertContract(side, market, market, now));
  await flush();
  assert.equal(count, 0);
  let emit!: (price: number, time: number) => void;
  let closed = 0;
  const session = () => monitorAlerts(store, 'A', null, {
    read: async () => feeds.alertContract(side, market, market, Date.now()),
    watch: ([input], _, report) => {
      count++;
      emit = (value, time) => report(input, { ...sample, time, value, checked: Date.now() });
      return () => { closed++; };
    },
  });
  let stop = session();
  await flush();
  emit(49, now + 1);
  stop();
  t.mock.timers.tick(3000);
  emit(51, now + 2);
  stop = session();
  await flush();
  emit(56, now + 2999);
  await flush();
  assert.equal((await alerts.loadAlerts(store, 'A')).events.length, 0);
  t.mock.timers.tick(500);
  store.fail = true;
  emit(51, now + 3500);
  await flush();
  store.fail = false;
  emit(52, now + 3500);
  t.mock.timers.tick(15_000);
  await flush();
  stop();
  stop = session();
  await flush();
  stop();
  const ledger = await alerts.loadAlerts(store, 'A');
  assert.equal(ledger.events.length, 1);
  assert.equal(ledger.alerts[0].ended, 'reached');
  assert.equal(ledger.events[0].kind === 'alert' && ledger.events[0].value, 51);
  assert.equal(ledger.events[0].at, now + 3500);
  assert.equal(count, 2);
  assert.equal(closed, 2);
});

test('a mounted Watchlist reviews replacements, handles Back, and keeps alerts after removing a save', async t => {
  time(t);
  const f = navigationFixture();
  const store = storage();
  await watch.changeWatchlist(store, 'A', save, 'save');
  const event = await fixture();
  let publish!: (value: number | null) => void;
  let retry = true;
  const shared = {
    '@react-native-async-storage/async-storage': store, './watchlistState': watch,
    '@/components/ui/ActionTray': f.load('../../components/ui/ActionTray/index.tsx'),
  };
  const saving = f.load('WatchSave.tsx', {
    ...shared, '@/features/wallet/components/ConnectionSheet': { ConnectionSheet: () => null },
    '@/features/wallet/components/useConnectionSheet': { useConnectionSheet: () => ({}) },
  });
  const panel = f.load('WatchAlertPanel.tsx', {
    ...shared, './WatchSave': saving, './watchAlerts': alerts,
    'react-native': { ActivityIndicator: 'Progress', AppState: {
      currentState: 'active', addEventListener: () => ({ remove() {} }),
    }, Text: 'Text', View: 'View', Pressable: 'Pressable', TextInput: 'TextInput',
    StyleSheet: { create: (s: object) => s } },
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({ client: null }) },
    './watchAlertFeeds': {
      readAlertContract: async (subject: alerts.AlertSubject) => {
        if (retry) throw Error('offline');
        return feeds.alertContract(subject, event, event, now);
      },
      watchAlertQuotes: ([input]: feeds.Input[], _: null, send: (row: feeds.Input, sample: alerts.Reading | null) => void) => {
        publish = value => send(input, value == null ? null : { ...sample, ...input.subject, value, kind: input.kind });
        publish(input.subject.label === 'No' ? 35 : 65);
        return () => {};
      },
    },
  }, { Date });
  const { Watchlist } = f.load('Watchlist.tsx', {
    ...shared, './WatchSave': saving, './WatchAlertPanel': panel, './UniversalSearch': { UniversalSearch: () => null },
    './catalog/marketRules': {}, './catalog/family': {}, './catalog/crypto': {}, './catalog/rounds': {},
    './catalog/savedSearches': {}, './polymarket.navigation': {},
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval() {} },
  }) as typeof import('./Watchlist');
  let tree!: ReactTestRenderer;
  const back = { current: null as (() => boolean) | null };
  const render = (walletKey: string | null) => act(async () => {
    const node = React.createElement(Watchlist, { walletKey, dismissPanel: back, onBack() {}, onDiscover() {} });
    if (tree) tree.update(node); else tree = create(node);
  });
  const find = (label: string) => tree.root.findAll(n =>
    typeof n.type === 'string' && n.props.accessibilityLabel === label).at(-1);
  const press = (label: string) => act(async () => {
    const button = find(label);
    assert.ok(button?.props.onPress && !button.props.disabled, label);
    button.props.onPress();
  });
  const goBack = () => act(async () => { assert.ok(back.current?.()); });
  const type = (raw: string) => act(async () => find('Probability')!.props.onChangeText(raw));
  const content = () => JSON.stringify(tree.toJSON());
  await render('A');
  t.after(async () => { await act(async () => tree.unmount()); });
  await press('Manage No for Question');
  await press('Set alert');
  assert.ok(find('Retry reading'));
  retry = false;
  await press('Retry reading');
  await act(async () => publish(null));
  assert.ok(find('Save alert')!.props.disabled);
  await act(async () => publish(35));
  await type('35');
  await press('Save alert');
  assert.match(content(), /above or below/);
  await type('40');
  await press('Save alert');
  assert.equal((await alerts.loadAlerts(store, 'A')).alerts[0].target.assetId, '101');
  await press('Edit alert');
  await press('Yes');
  await type('60');
  await press('Review replacement');
  assert.ok(find('Replace alert'));
  await goBack();
  assert.ok(find('Review replacement'));
  await press('Review replacement');
  await press('Replace alert');
  const [changed] = (await alerts.loadAlerts(store, 'A')).alerts;
  assert.equal(changed.target.assetId, '102');
  assert.equal(changed.above, false);
  await press('Remove No');
  await press('Watchlist alerts');
  assert.match(content(), /Yes at or below 60%/);
  await goBack();
  assert.equal(back.current?.(), false);
  await render('B');
  await press('Watchlist alerts');
  assert.doesNotMatch(content(), /Yes at or below/);
  assert.match(content(), /Save an outcome to track/);
  await render(null);
  assert.ok(!find('Watchlist alerts'));
});

test('a live book older than subscribe still yields a probability reading, while a stale book does not', async t => {
  time(t);
  const event = await fixture();
  const contract = feeds.alertContract(side, event, event, now);
  t.mock.method(client, 'fetchOrderBooks', async () => []);
  let socket!: ReadableStreamDefaultController<unknown>;
  t.mock.method(client, 'subscribe', async () => {
    const source = new ReadableStream({ start: controller => { socket = controller; } });
    return { [Symbol.asyncIterator]: () => source.values(), close: async () => {} };
  });
  const received: (alerts.Reading | null)[] = [];
  const stop = feeds.watchAlertQuotes([{ subject: side, kind: 'probability', contract }], null,
    (_, sample) => { received.push(sample); });
  t.after(stop);
  await flush();
  const book = (timestamp: number) => ({
    type: 'book', payload: { assetId: '101', conditionId: condition, timestamp,
      sequence: { epoch: 'a', value: timestamp }, bids: [{ price: '0.34', size: '4' }],
      asks: [{ price: '0.36', size: '8' }] },
  });
  socket.enqueue(book(now - 15_001));
  await flush();
  t.mock.timers.tick(120);
  await flush();
  assert.equal(received.at(-1)?.value ?? null, null, 'a book older than the freshness window cannot qualify');
  socket.enqueue(book(now - 2_000));
  await flush();
  t.mock.timers.tick(120);
  await flush();
  const reading = received.at(-1);
  assert.equal(reading?.value, 35, 'a live book from 2s before subscribe is still a fresh reading');
  const store = storage();
  await alerts.saveAlert(store, 'wallet', '70', reading!, { above: true });
  assert.equal((await alerts.loadAlerts(store, 'wallet')).alerts[0].level, 70);
});

test('a TWAP named feed allows Price to save from a live update and still rejects snapshots and the wrong source', async t => {
  time(t);
  const twap = await fixture(true, { resolutionSource: 'https://data.chain.link/streams/btc-usd-twap-60s-streams' });
  const contract = feeds.alertContract(fast, twap, twap, now);
  assert.equal(contract.round?.source, 'chainlink');
  const input: feeds.Input = { subject: fast, kind: 'price', contract };
  const received: number[] = [];
  const topics: string[] = [];
  const secure = {
    async subscribe(rows: { topic: string; symbols: string[]; onSubscribed: () => void }[]) {
      topics.push(rows[0].topic);
      assert.deepEqual(rows[0].symbols, ['btcusd']);
      rows[0].onSubscribed();
      return {
        close: async () => {},
        async *[Symbol.asyncIterator]() {
          t.mock.timers.tick(30);
          yield { type: 'subscribe', topic: 'prices.crypto.twap', payload: {
            symbol: 'btcusd', source: 'chainlink', windowSeconds: 60,
            data: [{ timestamp: now, value: '79999.00' }],
          } };
          yield { type: 'update', topic: 'prices.crypto.twap', payload: {
            symbol: 'btcusd', source: 'binance', value: '80010.00', timestamp: now + 10, windowSeconds: 60,
          } };
          yield { type: 'update', topic: 'prices.crypto.twap', payload: {
            symbol: 'btcusd', source: 'chainlink', value: '80000.22', timestamp: now - 2_000, windowSeconds: 60,
          } };
          yield { type: 'update', topic: 'prices.crypto', payload: {
            symbol: 'btcusd', source: 'chainlink', value: '80111.00', timestamp: now + 25,
          } };
        },
      };
    },
  } as unknown as SecureClient;
  const stop = feeds.watchAlertQuotes([input], secure, (_, price) => { if (price) received.push(price.value); });
  await flush();
  stop();
  assert.deepEqual(topics, ['prices.crypto.twap']);
  assert.deepEqual(received, [80000.22]);
  const store = storage();
  const reading = feeds.chainlinkPrice(input, {
    type: 'update', topic: 'prices.crypto.twap', payload: {
      symbol: 'btcusd', source: 'chainlink', value: '80000.22', timestamp: now - 2_000, windowSeconds: 60,
    },
  } as CryptoTwapPriceEvent, now, now)!;
  await alerts.saveAlert(store, 'wallet', '80001.25', reading, { above: true });
  assert.equal((await alerts.loadAlerts(store, 'wallet')).alerts[0].kind, 'price');
  assert.equal(feeds.chainlinkPrice(input, {
    type: 'update', topic: 'prices.crypto.twap', payload: {
      symbol: 'btcusd', source: 'chainlink', value: '80000.22', timestamp: now - 15_001, windowSeconds: 60,
    },
  } as CryptoTwapPriceEvent, now, now), null);
  const wrong = await fixture(true, { resolutionSource: 'https://data.chain.link/streams/eth-usd-twap-60s-streams' });
  assert.equal(feeds.alertContract(fast, wrong, wrong, now).round?.source, null);
  const rolled = feeds.alertContract(fast, twap, twap, end);
  assert.equal(rolled.status, 'closed');
  assert.equal(feeds.chainlinkPrice({ ...input, contract: rolled }, {
    type: 'update', topic: 'prices.crypto.twap', payload: {
      symbol: 'btcusd', source: 'chainlink', value: '80000.22', timestamp: end - 1_000, windowSeconds: 60,
    },
  } as CryptoTwapPriceEvent, end - 2_000, end), null);
});

test('reconnect, retry and a closed round recover or keep Save blocked without moving the draft subject', async t => {
  time(t);
  const event = await fixture();
  const contract = feeds.alertContract(side, event, event, now);
  t.mock.method(client, 'fetchOrderBooks', async () => []);
  let socket!: ReadableStreamDefaultController<unknown>;
  let connects = 0;
  t.mock.method(client, 'subscribe', async () => {
    connects++;
    const source = new ReadableStream({ start: controller => { socket = controller; } });
    return { [Symbol.asyncIterator]: () => source.values(), close: async () => {} };
  });
  const received: (number | null)[] = [];
  const stop = feeds.watchAlertQuotes([{ subject: side, kind: 'probability', contract }], null,
    (_, sample) => { received.push(sample?.value ?? null); });
  t.after(stop);
  await flush();
  const book = (asset: string, timestamp: number, bid: string, ask: string) => ({
    type: 'book', payload: { assetId: asset, conditionId: condition, timestamp,
      sequence: { epoch: 'a', value: timestamp }, bids: [{ price: bid, size: '4' }],
      asks: [{ price: ask, size: '8' }] },
  });
  socket.enqueue(book('101', now - 2_000, '0.34', '0.36'));
  await flush();
  t.mock.timers.tick(120);
  await flush();
  assert.equal(received.at(-1), 35);
  socket.close();
  await flush();
  t.mock.timers.tick(1_000);
  await flush();
  assert.equal(connects, 2);
  assert.equal(received.at(-1) ?? null, null, 'a lost subscription clears the reading until a new live book');
  socket.enqueue(book('101', Date.now() - 2_000, '0.34', '0.36'));
  await flush();
  t.mock.timers.tick(120);
  await flush();
  assert.equal(received.at(-1), 35);
  assert.equal(feeds.probability({ subject: side, kind: 'probability', contract }, {
    ...stream(now, '102', .65),
  }, now - 15_000, now), null, 'a late book for the other side cannot qualify');
  const closed = { ...contract, status: 'closed' as const };
  assert.equal(feeds.probability({ subject: side, kind: 'probability', contract: closed }, stream(now), now - 15_000, now), null);
});

test('a mounted editor keeps a typed draft through retry and only enables Save for a fresh reading', async t => {
  time(t);
  const f = navigationFixture();
  const store = storage();
  await watch.changeWatchlist(store, 'A', save, 'save');
  const event = await fixture();
  let publish!: (value: number | null) => void;
  let activate!: (status: string) => void;
  const shared = {
    '@react-native-async-storage/async-storage': store, './watchlistState': watch,
    '@/components/ui/ActionTray': f.load('../../components/ui/ActionTray/index.tsx'),
  };
  const saving = f.load('WatchSave.tsx', {
    ...shared, '@/features/wallet/components/ConnectionSheet': { ConnectionSheet: () => null },
    '@/features/wallet/components/useConnectionSheet': { useConnectionSheet: () => ({}) },
  });
  const panel = f.load('WatchAlertPanel.tsx', {
    ...shared, './WatchSave': saving, './watchAlerts': alerts,
    'react-native': { ActivityIndicator: 'Progress', AppState: {
      currentState: 'active', addEventListener: (_: string, fn: typeof activate) => {
        activate = fn; return { remove() {} };
      },
    }, Text: 'Text', View: 'View', Pressable: 'Pressable', TextInput: 'TextInput',
    StyleSheet: { create: (s: object) => s } },
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({ client: null }) },
    './watchAlertFeeds': {
      readAlertContract: async (subject: alerts.AlertSubject) => feeds.alertContract(subject, event, event, Date.now()),
      watchAlertQuotes: ([input]: feeds.Input[], _: null, send: (row: feeds.Input, sample: alerts.Reading | null) => void) => {
        publish = value => send(input, value == null ? null : {
          ...sample, ...input.subject, value, kind: input.kind, time: Date.now(), checked: Date.now(),
        });
        publish(null);
        return () => {};
      },
    },
  }, { Date });
  const { Watchlist } = f.load('Watchlist.tsx', {
    ...shared, './WatchSave': saving, './WatchAlertPanel': panel, './UniversalSearch': { UniversalSearch: () => null },
    './catalog/marketRules': {}, './catalog/family': {}, './catalog/crypto': {}, './catalog/rounds': {},
    './catalog/savedSearches': {}, './polymarket.navigation': {},
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval() {} },
  }) as typeof import('./Watchlist');
  let tree!: ReactTestRenderer;
  const back = { current: null as (() => boolean) | null };
  await act(async () => {
    tree = create(React.createElement(Watchlist, { walletKey: 'A', dismissPanel: back, onBack() {}, onDiscover() {} }));
  });
  t.after(async () => { await act(async () => tree.unmount()); });
  const find = (label: string) => tree.root.findAll(n =>
    typeof n.type === 'string' && n.props.accessibilityLabel === label).at(-1);
  const press = (label: string) => act(async () => {
    const button = find(label);
    assert.ok(button?.props.onPress && !button.props.disabled, label);
    button.props.onPress();
  });
  const content = () => JSON.stringify(tree.toJSON());
  await press('Manage No for Question');
  await press('Set alert');
  await act(async () => find('Probability')!.props.onChangeText('70'));
  assert.match(content(), /Waiting for a fresh market price/);
  assert.ok(find('Save alert')!.props.disabled);
  await press('Retry reading');
  assert.equal(find('Probability')!.props.value, '70');
  await act(async () => publish(35));
  assert.ok(!find('Save alert')!.props.disabled);
  await act(async () => activate('background'));
  assert.ok(find('Save alert')!.props.disabled);
  await act(async () => activate('active'));
  await act(async () => publish(35));
  await press('Save alert');
  assert.equal((await alerts.loadAlerts(store, 'A')).alerts[0].level, 70);
});

test('the application listener stays inert behind the preview gate and tears down on background and owner change', async t => {
  const f = navigationFixture();
  let enabled = false;
  let owner: string | null = 'A';
  const calls: string[] = [];
  let activate!: (status: string) => void;
  const { AlertListener } = f.load('AlertListener.tsx', {
    '@react-native-async-storage/async-storage': storage(),
    './navigationSession': { isPolymarketPreviewEnabled: () => enabled },
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({
      signer: owner && { descriptor: { address: owner } }, client: null,
    }) },
    'react-native': { AppState: { currentState: 'active',
      addEventListener: (_: string, fn: typeof activate) => { activate = fn; return { remove() {} }; } } },
    './watchAlertMonitor': {
      monitorAlerts: (_: unknown, wallet: string) => {
        calls.push('start ' + wallet);
        return () => calls.push('stop ' + wallet);
      },
    },
  });
  let tree!: ReactTestRenderer;
  const render = () => act(async () => {
    const node = React.createElement(AlertListener);
    if (tree) tree.update(node); else tree = create(node);
  });
  await render();
  t.after(async () => { await act(async () => tree.unmount()); });
  assert.deepEqual(calls, []);
  enabled = true;
  await render();
  activate('background');
  activate('active');
  activate('active');
  owner = 'B';
  await render();
  owner = null;
  await render();
  assert.deepEqual(calls, ['start A', 'stop A', 'start A', 'stop A', 'start B', 'stop B']);
});
