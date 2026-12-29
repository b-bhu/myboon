import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from '../navigationSession.fixture';
import * as navigation from '../polymarket.navigation';
import { client } from './client';
import { defaults, findMarkets, inPeriod, orderGroups, validDates, type Finder } from './marketFinder';
import { finderFixture } from './marketFinder.fixture';
import { criteriaKey, loadSearches, persistSearches, uniqueSearches, type FinderCriteria } from './savedSearches';
import * as search from './search';

const now = new Date('2027-01-10T12:00:00Z');
const day = 86_400_000;
const condition = (n: number) => '0x' + String(n).padStart(64, '0');
function event(id: number, options: object = {}) {
  return {
    id: String(id), title: 'Bitcoin price ' + id, slug: 'bitcoin-price-' + id, category: 'Crypto',
    active: true, closed: false, startTime: '2027-01-11T03:00:00Z', endDate: '2027-01-12T00:00:00Z',
    markets: [{
      id: String(id), slug: 'strike-' + id, question: 'Will Bitcoin reach $' + (70 + id) + 'K?',
      active: true, acceptingOrders: true, closed: false, version: 'v2', conditionId: condition(id),
      outcomes: ['No', 'Yes'], outcomePrices: ['0.25', '0.75'], volumeNum: 100000,
      positionIds: [String(id * 10), String(id * 10 + 1)], clobTokenIds: ['999', '998'], ...options,
    }],
  };
}
function sdk(t: TestContext, items: object[], later: object[] = []) {
  const urls: URL[] = [];
  const api = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    urls.push(url);
    if (url.pathname === '/public-search') return Response.json({ events: items });
    assert.equal(url.pathname, '/events/keyset');
    return Response.json(url.searchParams.has('after_cursor') ? { events: later }
      : { events: items, next_cursor: later.length ? 'next' : undefined });
  } });
  for (const name of ['listEvents', 'search'] as const) t.mock.method(client, name, api[name]);
  return urls;
}
const read = (filters: Partial<Finder> = {}, text = '', cursor?: search.SearchCursor) =>
  search.searchPage({ text, scope: 'Crypto', shortcut: null, finder: { ...defaults(!text), ...filters } },
    cursor, new AbortController().signal, now);
const assets = (groups: search.SearchGroup[]) => groups.flatMap(g => g.lines.flatMap(l => l.choices.map(c => c.target?.assetId)));

function book(assetId: string, size: string, bid = '0.70', ask = '0.75') {
  return { conditionId: condition(Math.floor(Number(assetId) / 10)), assetId,
    bids: [{ price: bid, size: '10' }], asks: [{ price: '0.98', size: '100' }, { price: ask, size }] };
}

test('Search and All markets require volume, chance and depth on the same exact outcome, not the opposing book', async t => {
  const urls = sdk(t, [event(1), event(2, { volumeNum: 99999 }), event(3, { outcomePrices: [] })]);
  const calls = t.mock.method(client, 'fetchOrderBooks', async () => [
    book('11', '20'), book('10', '19.99', '0.23', '0.25'),
  ]);
  const filters = { depth: '20', spread: '5', probability: 'middle', volume: '100000' } as const;
  const all = await read(filters);
  assert.equal(urls[0].searchParams.get('closed'), 'false');
  assert.equal(urls[0].searchParams.get('order'), 'volume');
  assert.deepEqual(assets(all.groups), ['11']);
  assert.deepEqual(assets((await read(filters, 'BTC')).groups), ['11']);
  assert.equal(all.groups[0].lines[0].choices[0].target?.side, 'no');
  assert.deepEqual(all.groups[0].lines[0].choices[0].quote, { spread: 5, ask: 0.75, depth: 20 });
  assert.equal(calls.mock.callCount(), 2);
  assert.deepEqual(calls.mock.calls[0].arguments[0], [{ assetId: '10' }, { assetId: '11' }]);
  assert.deepEqual(assets((await read({ ...filters, spread: '2' })).groups), []);
  assert.deepEqual(assets((await read({ ...filters, depth: '50' })).groups), []);
  assert.deepEqual(assets((await read(filters, 'BTC no')).groups), []);
});

test('a missing, one-sided, crossed or mismatched snapshot never supplies a spread', async t => {
  sdk(t, [event(1), event(2), event(3)]);
  t.mock.method(client, 'fetchOrderBooks', async () => [
    { ...book('11', '25'), bids: [] }, book('20', '50', '0.76'), book('21', '40', '0.75'),
    { ...book('30', '30'), conditionId: condition(4) }, { ...book('31', '20'), asks: [] },
  ]);
  assert.deepEqual(assets((await read({ spread: '10' })).groups), []);
  assert.deepEqual(assets((await read({ depth: '20' })).groups), ['11']);
  const sorted = await read({ sort: 'liquidity' });
  assert.equal(sorted.groups[0].lines[0].choices[0].target?.assetId, '11');
  assert.equal(sorted.groups[0].lines[0].choices[1].quote, undefined);
});

test('chance endpoints are inclusive, unavailable prices stay unknown, and stable sort covers merged pages', async t => {
  sdk(t, [event(2), event(1), event(3, { outcomePrices: [] })],
    [event(2), event(4, { volumeNum: 900000, outcomePrices: ['0.24', '0.76'] })]);
  const first = await read({ probability: 'middle' });
  assert.ok(first.cursor);
  assert.deepEqual(assets(first.groups), ['10', '11', '20', '21']);
  const second = await read({}, '', first.cursor);
  assert.deepEqual(assets((await read({ probability: 'low' }, '', first.cursor)).groups), ['40']);
  assert.deepEqual(assets((await read({ probability: 'high' }, '', first.cursor)).groups), ['41']);
  const groups = search.mergeSearchGroups(first.groups, second.groups);
  assert.deepEqual(assets(orderGroups(groups, 'chance')), ['41', '40', '11', '10', '21', '20']);
  assert.deepEqual(assets(orderGroups(groups, 'volume')), ['40', '41', '10', '11', '20', '21']);
  assert.deepEqual(assets((await read({}, 'BTC')).groups).slice(0, 2), ['20', '21']);
});

test('date filters include both UTC endpoints, reject malformed dates and recompute relative periods on reopen', async t => {
  sdk(t, [event(1)]);
  const line = (await read()).groups[0].lines[0];
  const dates: Finder = { ...defaults(), window: 'dates', from: '2027-01-11', to: '2027-01-12' };
  const inside = (time: string) => inPeriod({ ...line, eventTime: Date.parse(time) }, dates, +now);
  assert.equal(inside('2027-01-11T00:00:00Z'), true);
  assert.equal(inside('2027-01-12T23:59:59.999Z'), true);
  assert.equal(inside('2027-01-13T00:00:00Z'), false);
  for (const patch of [{ from: '2027-02-29' }, { from: '' }, { to: '2026-01-01' }, { to: '2027-13-01' }]) {
    assert.equal(validDates({ ...dates, ...patch }), false);
  }
  const tomorrow = { ...defaults(), window: 'tomorrow' as const };
  assert.equal(inPeriod(line, tomorrow, +now), true);
  assert.equal(inPeriod(line, tomorrow, +now + day), false);
  assert.equal(inPeriod(line, dates, +now + 5 * day), true);
  assert.equal(inPeriod(line, { ...dates, window: 'weekend' }, +now), false);
  assert.equal(inPeriod({ ...line, closeTime: +now + 2 * day }, { ...dates, window: '48h' }, +now), false);
  const groups = await findMarkets((await read()).groups, { ...dates, format: 'fast' }, +now, new AbortController().signal);
  assert.equal(groups.length, 0);
});

test('exact intervals, market type and settled status remain aligned on the same question', async t => {
  const round = (id: number, minutes: number) => ({
    ...event(id, { outcomes: ['Up', 'Down'] }), slug: 'btc-updown-' + minutes + 'm-' + id,
    title: 'Bitcoin Up or Down', startTime: now.toISOString(), endDate: new Date(+now + minutes * 60_000).toISOString(),
  });
  sdk(t, [round(1, 5), round(2, 15), event(3, { closed: true, resolutionStatus: 'resolved' }),
    event(4, { groupItemTitle: '$50,000 to $75,000' }), event(5, { closed: true })]);
  assert.deepEqual(assets((await read({ status: 'live', format: 'fast' }, 'BTC down 5m')).groups), ['11']);
  assert.deepEqual(assets((await read({ format: 'range' })).groups), ['40', '41']);
  assert.deepEqual(assets((await read({ status: 'resolved' })).groups), ['30', '31']);
  assert.deepEqual(assets((await read({ status: 'pending' })).groups), ['50', '51']);
});

test('closing soon uses the earliest trading cutoff and a repeated cursor discloses incomplete results', async t => {
  const sdk = createPublicClient({ fetch: async () => Response.json({
    events: [event(1), event(2, { endDate: '2027-01-11T14:00Z' })], next_cursor: 'same',
  }) });
  t.mock.method(client, 'listEvents', sdk.listEvents);
  const first = await read({ sort: 'soon' });
  assert.deepEqual(first.groups.map(group => group.id), ['2', '1']);
  assert.ok(first.cursor);
  const repeated = await read({ sort: 'soon' }, '', first.cursor);
  assert.equal(repeated.limited, true);
  assert.equal(repeated.cursor, undefined);
});

function storage() {
  const data = new Map<string, string>();
  return {
    data, failRead: false, failWrite: false,
    async getItem(key: string) {
      if (this.failRead) throw Error('offline');
      return data.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      if (this.failWrite) throw Error('offline');
      data.set(key, value);
    },
  };
}

test('saved criteria dedupe equivalent inputs across case and whitespace without storing quotes or crossing wallets', async () => {
  const store = storage();
  const criteria: FinderCriteria = { text: ' BTC   down ', scope: 'Crypto',
    finder: { ...defaults(), window: 'tomorrow', sort: 'tight', depth: '50' } };
  const a = { name: 'Coin', criteria };
  const b = { name: 'Duplicate', criteria: { ...criteria, text: 'btc down' } };
  const c = { name: 'Volume', criteria: { ...criteria, finder: { ...criteria.finder, sort: 'volume' as const } } };
  const unique = uniqueSearches([a, b, c]);
  assert.equal(unique.length, 2);
  await persistSearches(store, 'Wallet-A', [a, b, c]);
  assert.deepEqual((await loadSearches(store, 'wallet-a')).map(item => item.name), ['Coin', 'Volume']);
  assert.deepEqual(await loadSearches(store, 'wallet-b'), []);
  assert.equal(criteriaKey((await loadSearches(store, 'wallet-a'))[0].criteria), criteriaKey(criteria));
  await assert.rejects(persistSearches(store, '', [a]));
  await persistSearches(store, 'wallet-a', []);
  assert.deepEqual(await loadSearches(store, 'wallet-a'), []);
});

async function mounted(t: TestContext, store = storage()) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = navigationFixture();
  const reads: search.SearchCriteria[] = [];
  const { UniversalSearch } = f.load('UniversalSearch.tsx', {
    ...finderFixture(f, store),
    './catalog/search': { ...search, searchPage: async (criteria: search.SearchCriteria) => {
      reads.push(criteria);
      return { groups: [] };
    } },
    './polymarket.navigation': navigation,
    '@/components/ui/ActionTray': { ActionTray: ({ children }: { children: React.ReactNode }) => children },
  }) as typeof import('../UniversalSearch');
  let tree!: ReactTestRenderer;
  const render = async (walletKey: string | null, visible = true) => act(async () => {
    const node = React.createElement(UniversalSearch, {
      walletKey, visible, destination: 'More', allMarkets: true, onClose() {}, onInspect() {}, restoreFocusRef: { current: null },
    });
    if (tree) tree.update(node);
    else tree = create(node);
  });
  const tick = () => act(async () => { t.mock.timers.tick(300); });
  const control = (name: string) => tree.root.findAll(node =>
    typeof node.type === 'string' && node.props.accessibilityLabel === name).at(-1);
  const press = async (name: string) => act(async () => {
    const node = control(name);
    assert.ok(node?.props.onPress, name);
    assert.ok(!node.props.disabled, name);
    node.props.onPress();
  });
  const change = (name: string, value: string) => act(async () => control(name)!.props.onChangeText(value));
  await render('wallet-a');
  await tick();
  t.after(async () => { await act(async () => tree.unmount()); });
  return { reads, render, control, press, tick, change };
}

test('mounted filters stage changes, discard without reads and validate UTC dates before applying', async t => {
  const ui = await mounted(t);
  const last = () => ui.reads.at(-1)!;
  assert.equal(last().scope, 'Everywhere');
  assert.equal(last().finder?.sort, 'volume');
  assert.equal(last().finder?.status, 'open');
  await ui.press('Filters');
  await ui.press('Crypto');
  await ui.press('Cancel');
  await ui.tick();
  assert.equal(ui.reads.length, 1);
  await ui.press('Filters');
  await ui.press('Sports');
  await ui.press('Date range');
  await ui.change('From', '2027-03-03');
  await ui.change('Through', '2027-02-28');
  assert.equal(ui.control('Choose a valid date range')?.props.disabled, true);
  await ui.change('Through', '2027-03-04');
  await ui.press('Advanced');
  await ui.press('20+ shares');
  await ui.press('2¢ or less');
  await ui.press('Show markets');
  await ui.tick();
  assert.equal(last().scope, 'Sports');
  assert.deepEqual(last().finder, { ...defaults(true), depth: '20', spread: '2', window: 'dates',
    from: '2027-03-03', to: '2027-03-04' });
  await ui.press('Remove 20+ shares');
  await ui.press('Sort markets');
  await ui.press('Highest chance');
  await ui.tick();
  assert.equal(last().finder?.depth, 'all');
  assert.equal(last().finder?.spread, '2');
  assert.equal(last().finder?.sort, 'chance');
  await ui.press('Filters');
  await ui.press('Reset');
  await ui.press('Cancel');
  assert.ok(ui.control('Remove 2¢ or less'));
  await ui.press('Clear filters');
  await ui.tick();
  assert.deepEqual(last().finder, defaults(true));
});

test('a failed read or write is retriable and wallet/guest searches reopen only in their own session', async t => {
  const store = storage();
  store.failRead = true;
  const ui = await mounted(t, store);
  assert.equal(ui.control('Save search'), undefined);
  store.failRead = false;
  await ui.press('Saved searches unavailable. Retry');
  await ui.change('Search Polymarket', 'BTC 15m down');
  await ui.press('Filters');
  await ui.press('Crypto');
  await ui.press('Tomorrow');
  await ui.press('Show markets');
  await ui.press('Save search');
  await ui.change('Search name', 'Future rounds');
  store.failWrite = true;
  await ui.press('Save search');
  assert.equal(store.data.size, 0);
  store.failWrite = false;
  await ui.press('Save search');
  assert.ok(ui.control('Saved'));
  await ui.render('wallet-b');
  assert.equal(ui.control('Saved searches'), undefined);
  await ui.render(null);
  await ui.press('Save search');
  await ui.change('Search name', 'Guest');
  await ui.press('Save search');
  assert.equal(store.data.size, 1);
  await ui.render(null, false);
  await ui.render(null);
  await ui.press('Saved searches');
  assert.ok(ui.control('Open saved search Guest'));
  await ui.render('wallet-a');
  await ui.press('Saved searches');
  assert.equal(ui.control('Open saved search Guest'), undefined);
  await ui.press('Open saved search Future rounds');
  await ui.tick();
  assert.equal(ui.reads.at(-1)?.text, 'BTC 15m down');
  assert.equal(ui.reads.at(-1)?.scope, 'Crypto');
  assert.equal(ui.reads.at(-1)?.finder?.window, 'tomorrow');
  await ui.press('Saved');
  await ui.press('Remove search');
  assert.deepEqual(await loadSearches(store, 'wallet-a'), []);
});
