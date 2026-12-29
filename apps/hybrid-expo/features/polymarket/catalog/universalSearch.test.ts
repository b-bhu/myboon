import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from '../navigationSession.fixture';
import * as navigation from '../polymarket.navigation';
import { inspectMarket } from '../inspection';
import { client } from './client';
import * as search from './search';
import { finderFixture } from './marketFinder.fixture';
import { searchTerms } from './searchTerms';

const now = new Date('2027-01-10T12:02:00Z');
function line(id: string, question: string, changes: object = {}) {
  return {
    id, slug: 'line-' + id, question, version: 'v2', conditionId: '0x' + id.padStart(64, 'a'),
    outcomes: ['Yes', 'No'], outcomePrices: ['0.6', '0.4'], positionIds: [id + '1', id + '2'],
    clobTokenIds: [id + '3', id + '4'], active: true, closed: false, acceptingOrders: true, ...changes,
  };
}
const fixture = {
  id: '10', title: 'Liverpool vs Everton', slug: 'epl-liv-eve-2027-01-10',
  active: true, closed: false, live: true, startTime: '2027-01-10T12:00:00Z',
  tags: [{ id: '1', label: 'Sports', slug: 'sports' }],
  markets: [
    line('20', 'Liverpool win', { sportsMarketType: 'moneyline' }),
    line('21', 'Draw', { sportsMarketType: 'moneyline', outcomes: ['No', 'Yes'] }),
    line('25', 'Handicap', { sportsMarketType: 'spreads', outcomes: ['Liverpool -1.5', 'Everton +1.5'] }),
  ],
};
const totals = {
  ...fixture, id: '11', parentEventId: 10, slug: 'epl-liv-eve-totals', title: 'Total goals',
  markets: [
    line('22', 'Match total 2.5', { sportsMarketType: 'soccer_totals', outcomes: ['Over', 'Under'] }),
    line('23', 'Liverpool team total 2.5', { sportsMarketType: 'team_totals', outcomes: ['Under', 'Over'] }),
  ],
};
const closed = {
  ...totals, id: '12', closed: true,
  markets: [line('24', 'Match total 3.5', { sportsMarketType: 'totals', closed: true, outcomes: ['Over', 'Under'],
    version: 'v1', umaResolutionStatus: 'resolved' })],
};
const prediction = {
  id: '81', title: 'Will Bitcoin trade above $70,000?', slug: 'bitcoin-price', active: true, closed: false,
  category: 'Crypto', markets: [line('82', 'Bitcoin above $70,000?')],
};
const round = {
  ...prediction, id: '83', title: 'Bitcoin Up or Down', slug: 'btc-updown-5m-1234',
  startTime: '2027-01-10T12:00:00Z', endDate: '2027-01-10T12:05:00Z',
  markets: [line('84', 'Bitcoin Up or Down', { outcomes: ['Up', 'Down'] })],
};
const past = {
  ...round, id: '85', slug: 'btc-updown-5m-1111', closed: true,
  startTime: '2027-01-08T12:00:00Z', endDate: '2027-01-08T12:05:00Z',
  markets: [line('86', 'Bitcoin Up or Down', { outcomes: ['Down', 'Up'], closed: true })],
};
const criteria = (text: string, scope: search.SearchScope = 'Everywhere', shortcut: search.SearchCriteria['shortcut'] = null) =>
  ({ text, scope, shortcut });

function setup(t: TestContext, hits: object[], later?: object[]) {
  const urls: URL[] = [];
  const sdk = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    urls.push(url);
    if (url.pathname === '/public-search') {
      const first = url.searchParams.get('page') === '1';
      return Response.json({ events: first ? hits : later ?? [], pagination: { hasMore: first && !!later, totalResults: 56 } });
    }
    if (url.pathname === '/events/keyset') {
      const events = url.searchParams.has('parent_event_id') ? [totals, closed] : url.searchParams.has('id') ? [fixture] : hits;
      return Response.json({ events });
    }
    const found = [fixture, totals, closed, prediction, round, past].find(e => url.pathname === '/events/' + e.id);
    assert.ok(found, url.pathname);
    return Response.json(found);
  } });
  for (const name of ['search', 'listEvents', 'fetchEvent'] as const) t.mock.method(client, name, sdk[name]);
  return { urls, sdk };
}

const page = (query: search.SearchCriteria, cursor?: search.SearchCursor) =>
  search.searchPage(query, cursor, new AbortController().signal, now);

test('football aliases preserve the match total, team total, signed spread, Draw and reversed No', async t => {
  const { urls, sdk } = setup(t, [fixture, totals]);
  const result = await page(criteria('LFC under 2.50', 'Sports'));
  assert.equal(urls[0].searchParams.get('q'), 'liverpool');
  assert.equal(result.groups.length, 1);
  const group = result.groups[0];
  assert.equal(group.id, '10');
  assert.equal(group.failed, false);
  assert.deepEqual(group.lines.map(row => [row.label, row.choices[0].target?.assetId]), [
    ['Match total 2.5', '222'], ['Liverpool team total 2.5', '231'],
  ]);
  const under = group.lines[0].choices[0].target!;
  assert.equal(under.eventId, '11');
  assert.equal(under.rootEventId, '10');
  assert.equal((await inspectMarket(under, undefined, sdk))?.outcome, 'Under');
  for (const [query, asset] of [['LIV match under 2.5', '222'], ['Liverpool team total over 2.5', '232'],
    ['LFC draw No', '211'], ['Liverpool −1.5', '251'], ['EFC +1.5', '252']]) {
    const groups = (await page(criteria(query))).groups;
    assert.deepEqual(groups.flatMap(g => g.lines.flatMap(l => l.choices.map(c => c.target?.assetId))), [asset], query);
  }
  assert.deepEqual((await page(criteria('Liverpool +1.5'))).groups, []);
  assert.equal(searchTerms('English Premier League').sdkQuery, 'Premier League');
  assert.equal(searchTerms('L.F.C. under 2.5').sdkQuery, 'liverpool');
});

test('venue spreads name the giving team, and team totals use the specific team and half', async t => {
  // SDK event 1604142 supplies team-only spread labels and the handicap in
  // the question. Its totals repeat the entire match name before each team.
  const title = 'Aston Villa FC vs. Liverpool FC';
  const spread = (id: string, giving: string, other: string, half = false) =>
    line(id, (half ? '1st Half ' : '') + 'Spread: ' + giving + ' (-1.5)', {
      groupItemTitle: giving + (half ? ' 1st Half' : '') + ' (-1.5)',
      sportsMarketType: half ? 'first_half_spreads' : 'spreads', line: -1.5, outcomes: [giving, other],
    });
  const total = (id: string, name: string, sportsMarketType: string) =>
    line(id, title + ': ' + name, { sportsMarketType, groupItemTitle: name, line: 2.5, outcomes: ['Over', 'Under'] });
  const event = {
    ...fixture, title, id: '1604142', slug: 'epl-ast-liv', markets: [
      spread('7992569', 'Aston Villa FC', 'Liverpool FC'), spread('7992570', 'Liverpool FC', 'Aston Villa FC'),
      spread('7993821', 'Liverpool FC', 'Aston Villa FC', true),
      total('7992591', 'O/U 2.5', 'totals'), total('7992618', '1st Half O/U 2.5', 'first_half_totals'),
      total('7992643', 'Liverpool FC O/U 2.5', 'soccer_team_totals'),
      total('7992653', 'Liverpool FC 1st Half O/U 2.5', 'soccer_first_half_team_totals'),
      total('7992644', 'Aston Villa FC O/U 2.5', 'soccer_team_totals'),
    ],
  };
  const sdk = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/public-search') return Response.json({ events: [event] });
    return Response.json(url.pathname === '/events/keyset' ? { events: [] } : event);
  } });
  for (const name of ['search', 'fetchEvent', 'listEvents'] as const) t.mock.method(client, name, sdk[name]);
  for (const [query, expected] of [
    ['Liverpool -1.50', '79925701'], ['Liverpool +1.5', '79925692'], ['Aston Villa +1.5', '79925702'],
    ['LFC 1st half -1.5', '79938211'], ['Liverpool match total under 2.5', '79925912'],
    ['Liverpool team total under 2.5', '79926432'], ['Liverpool 1st half team total over 2.5', '79926531'],
    ['Aston Villa team total under 2.5', '79926442'],
  ]) {
    const { groups } = await page(criteria(query));
    assert.deepEqual(groups.flatMap(g => g.lines.flatMap(l => l.choices.map(c => c.target?.assetId))), [expected], query);
    if (query === 'Liverpool +1.5') assert.equal(groups[0].lines[0].choices[0].label, 'Liverpool FC +1.5');
  }
});

test('another SDK page can add a closed child under an existing fixture without losing or duplicating either side', async t => {
  const { urls, sdk } = setup(t, [fixture], [fixture, closed, closed]);
  const query = criteria('Liverpool');
  const first = await page(query);
  assert.ok(first.cursor);
  const second = await page(query, first.cursor);
  const groups = search.mergeSearchGroups(first.groups, second.groups);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].lines.length, 4);
  assert.equal(groups[0].lines[0].choices.length, 2, 'no implicit Yes for an ambiguous match');
  const settled = groups[0].lines.find(l => l.id === '12:24')!;
  assert.equal(settled.status, 'Settled');
  assert.equal(settled.choices[1].target?.assetId, '244');
  assert.equal((await inspectMarket(settled.choices[1].target!, undefined, sdk))?.outcome, 'Under');
  assert.equal(urls[1].searchParams.get('page'), '2');
  assert.equal(urls[1].searchParams.get('keep_closed_markets'), '1');
  assert.deepEqual((await page(criteria('Liverpool under 3.5', 'Sports', 'Settled'))).groups[0].lines.map(l => l.id), ['12:24']);
  const family = await search.searchFamily('10', query, new AbortController().signal, now);
  assert.ok(family.lines.some(l => l.id === '11:22'));
});

test('blank browsing uses the SDK catalog and actual Live and Today evidence, independent of Discover', async t => {
  const { urls } = setup(t, [fixture, prediction]);
  const popular = await page(criteria(''));
  assert.equal(urls[0].pathname, '/events/keyset');
  assert.equal(urls[0].searchParams.get('order'), 'volume24hr');
  assert.equal(popular.groups.length, 2);
  assert.deepEqual((await page(criteria('', 'Sports', 'Live'))).groups.map(g => g.id), ['10']);
  assert.equal(urls[1].searchParams.get('tag_slug'), 'sports');
  assert.deepEqual((await page(criteria('', 'Everywhere', 'Today'))).groups.map(g => g.id), ['10']);
  assert.deepEqual((await page(criteria('Liverpool', 'Politics'))).groups, []);
});

test('dated BTC rounds retain their exact window, labels, and asset without aliasing a price target', async t => {
  const { sdk } = setup(t, [round, past, prediction]);
  const dated = await page(criteria('BTC 5 minutes down 2027-01-08', 'Crypto'));
  assert.deepEqual(dated.groups.map(g => g.id), ['85']);
  const target = dated.groups[0].lines[0].choices[0].target!;
  assert.equal(target.roundSlug, past.slug);
  assert.equal(target.assetId, '861');
  assert.equal((await inspectMarket(target, undefined, sdk, now))?.status, 'Closed');
  assert.deepEqual((await page(criteria('XBT $70k'))).groups.map(g => g.id), ['81']);
  assert.deepEqual((await page(criteria('BTC 5m', 'Crypto', 'Live'))).groups.map(g => g.id), ['83']);
  assert.deepEqual((await page(criteria('BTC 15m'))).groups, []);
  assert.deepEqual((await page(criteria('BTC 5m 2027-01-12'))).groups, []);
  assert.deepEqual((await page(criteria('BTC 5m 12:05 UTC'))).groups, []);
  assert.equal((await page(criteria('BTC up or down'))).groups[0].lines[0].choices.length, 2);
});

test('a dated BTC query pages through past SDK windows even when public search omits the round', async t => {
  const urls: URL[] = [];
  const actual = {
    ...past, slug: 'btc-updown-5m-1798372800', startTime: '2026-12-27T12:00:00Z', endDate: '2026-12-27T12:05:00Z',
  };
  const sdk = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    urls.push(url);
    if (url.pathname === '/public-search') return Response.json({ events: [round] });
    if (url.pathname === '/events/85') return Response.json(actual);
    return Response.json(url.searchParams.has('after_cursor') ? { events: [actual] }
      : { events: [{ ...actual, id: '87', endDate: '2026-12-27T12:15:00Z' }], next_cursor: 'next-window' });
  } });
  for (const name of ['search', 'listEvents'] as const) t.mock.method(client, name, sdk[name]);
  const query = criteria('BTC 5m down 2026-12-27 12:00 UTC');
  const first = await page(query);
  assert.equal(urls[0].pathname, '/events/keyset');
  assert.equal(urls[0].searchParams.get('tag_slug'), 'bitcoin');
  assert.equal(urls[0].searchParams.get('closed'), 'any');
  assert.equal(urls[0].searchParams.get('start_time_min'), '2026-12-27T12:00:00.000Z');
  assert.equal(urls[0].searchParams.get('start_time_max'), '2026-12-27T12:01:00.000Z');
  assert.deepEqual(first.groups, []);
  assert.ok(first.cursor);
  const second = await page(query, first.cursor);
  assert.equal(urls[1].searchParams.get('after_cursor'), 'next-window');
  const target = second.groups[0].lines[0].choices[0].target!;
  assert.equal(target.roundSlug, actual.slug);
  assert.equal(target.assetId, '861');
  assert.equal((await inspectMarket(target, undefined, sdk, now))?.outcome, 'Down');
});

test('a failed family read preserves source hits and allows a targeted retry', async t => {
  const { sdk } = setup(t, [fixture, totals]);
  t.mock.method(client, 'fetchEvent', async () => { throw Error('offline'); });
  const query = criteria('LFC under 2.5');
  const group = (await page(query)).groups[0];
  assert.ok(group.failed);
  assert.equal(group.lines[0].choices[0].target?.assetId, '222');
  t.mock.method(client, 'fetchEvent', sdk.fetchEvent);
  const retry = await search.searchFamily(group.id, query, new AbortController().signal, now);
  assert.equal(search.mergeSearchGroups([group], [retry])[0].failed, false);
});

test('a failed parent batch retains the child and other results, retrying only the orphaned fixture', async t => {
  const other = { ...prediction, title: 'Liverpool city elections' };
  const { sdk, urls } = setup(t, [totals, other]);
  const controller = new AbortController();
  t.mock.method(client, 'listEvents', (...args: Parameters<typeof client.listEvents>) => {
    if (args[0]?.ids) {
      assert.deepEqual(args[0].ids, [10]);
      assert.equal(args[1]?.signal, controller.signal);
      throw Error('parent batch offline');
    }
    return sdk.listEvents(...args);
  });
  const query = criteria('Liverpool');
  const first = await search.searchPage(query, undefined, controller.signal, now);
  assert.deepEqual(first.groups.map(g => [g.id, g.failed]), [['10', true], ['81', false]]);
  assert.equal(first.groups[0].lines[0].choices[1].target?.assetId, '222');
  assert.deepEqual(urls.map(u => u.pathname), ['/public-search']);
  const recovered = await search.searchFamily('10', query, controller.signal, now);
  const merged = search.mergeSearchGroups(first.groups, [recovered]);
  assert.deepEqual(merged.map(g => [g.id, g.failed]), [['10', false], ['81', false]]);
  assert.equal(merged[0].title, fixture.title);
  assert.equal(merged[0].lines.filter(l => l.id === '11:22').length, 1);
  assert.deepEqual(urls.map(u => u.pathname), ['/public-search', '/events/10', '/events/keyset']);
});

test('aborting parent enrichment cannot return a partial page', async t => {
  setup(t, [totals]);
  const controller = new AbortController();
  const cancelled = Error('cancelled during parent read');
  t.mock.method(client, 'listEvents', () => {
    controller.abort();
    throw cancelled;
  });
  await assert.rejects(search.searchPage(criteria('Liverpool'), undefined, controller.signal, now),
    error => error === cancelled);
});

type Page = { groups: search.SearchGroup[]; cursor?: string };
type Pending = { input: search.SearchCriteria; cursor?: string; signal: AbortSignal;
  resolve: (page: Page) => void; reject: (error: Error) => void };

async function mounted(t: TestContext, readFamily = search.searchFamily) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = navigationFixture();
  const routes: unknown[] = [];
  f.router.push = href => { routes.push(href); };
  const pending: Pending[] = [];
  const { UniversalSearch } = f.load('UniversalSearch.tsx', {
    ...finderFixture(f),
    '@/components/ui/ActionTray': { ActionTray: ({ children }: { children: React.ReactNode }) => children },
    './catalog/search': {
      ...search, searchFamily: readFamily,
      searchPage: (input: search.SearchCriteria, cursor: string | undefined, signal: AbortSignal) =>
        new Promise<Page>((resolve, reject) => pending.push({ input, cursor, signal, resolve, reject })),
    },
    './polymarket.navigation': navigation,
  }) as typeof import('../UniversalSearch');
  let tree!: ReactTestRenderer;
  const render = (walletKey: string | null = 'wallet-a', visible = true) => act(() => {
    const screen = React.createElement(UniversalSearch, {
      walletKey, visible, destination: 'Sports', onInspect() {}, onClose() {}, restoreFocusRef: { current: null },
    });
    if (tree) tree.update(screen);
    else tree = create(screen);
  });
  await render();
  t.after(async () => { await act(() => tree.unmount()); });
  const press = (accessibilityLabel: string) => act(() => {
    const button = tree.root.findAll(node => typeof node.type === 'string' && node.props.accessibilityLabel === accessibilityLabel)[0];
    assert.ok(button, accessibilityLabel);
    button.props.onPress({ currentTarget: { label: accessibilityLabel } });
  });
  const field = () => tree.root.findByProps({ accessibilityLabel: 'Search Polymarket' }).props;
  const tick = () => act(async () => { t.mock.timers.tick(300); });
  const change = async (value: string) => {
    await act(() => field().onChangeText(value));
    await tick();
  };
  const visible = () => JSON.stringify(tree.toJSON());
  return { f, routes, render, pending, tick, press, field, change, visible };
}

test('rapid input and scope switches abort old reads; page failures keep results and retry only the missing page', async t => {
  setup(t, [fixture, totals]);
  const result = await page(criteria('Liverpool under 2.5', 'Sports'));
  const ui = await mounted(t);
  await ui.tick();
  assert.equal(ui.pending[0].input.scope, 'Sports');
  await ui.change('Liv');
  await ui.change('Liverpool under 2.5');
  assert.ok(ui.pending[1].signal.aborted);
  await act(async () => ui.pending[2].resolve({ ...result, cursor: 'page-2' }));
  await act(async () => ui.pending[1].resolve({ groups: [] }));
  assert.match(ui.visible(), /Match total 2.5/);
  await ui.press('Show more events');
  assert.equal(ui.pending[3].cursor, 'page-2');
  await act(async () => ui.pending[3].reject(Error('offline')));
  assert.match(ui.visible(), /out of date/);
  assert.match(ui.visible(), /Status unavailable/);
  assert.match(ui.visible(), /Match total 2.5/);
  await ui.press('Retry search');
  assert.equal(ui.pending[4].cursor, 'page-2');
  await ui.press('Everywhere');
  await ui.tick();
  assert.ok(ui.pending[4].signal.aborted);
  assert.equal(ui.pending[5].cursor, undefined);
  assert.equal(ui.pending[5].input.scope, 'Everywhere');
  await act(async () => ui.pending[4].resolve(result));
  await act(async () => ui.pending[5].resolve({ groups: [] }));
  assert.doesNotMatch(ui.visible(), /Match total 2.5/);
  assert.match(ui.visible(), /No matching markets/);
  await ui.press('Broaden search');
  assert.equal(ui.field().value, '');
  await ui.tick();
  await act(async () => ui.pending.at(-1)!.reject(Error('failed')));
  assert.match(ui.visible(), /Search unavailable/);
  assert.doesNotMatch(ui.visible(), /No matching markets/);
});

test('View markets opens the exact second line read-only and Back restores query, focus and committed wallet recents', async t => {
  setup(t, [fixture, totals]);
  const result = await page(criteria('Liverpool under 2.5', 'Sports'));
  const ui = await mounted(t);
  await ui.change('Liverpool under 2.5');
  await act(async () => ui.pending.at(-1)!.resolve(result));
  await ui.press('View markets for Liverpool vs Everton');
  const label = 'Inspect Liverpool team total 2.5, Under';
  await ui.press(label);
  assert.deepEqual(ui.routes, [navigation.getPolymarketInspectionHref(result.groups[0].lines[1].choices[0].target!)]);
  ui.f.screenFocused = false;
  await ui.render();
  ui.f.screenFocused = true;
  await ui.render();
  assert.equal(ui.field().value, 'Liverpool under 2.5');
  assert.equal(ui.f.focused.at(-1), label);
  assert.match(ui.visible(), /Liverpool team total 2.5/);
  await act(() => ui.field().onSubmitEditing());
  await ui.change('uncommitted letters');
  await ui.press('Clear search');
  assert.doesNotMatch(ui.visible(), /uncommitted letters/);
  assert.equal(ui.visible().match(/Remove Liverpool under 2.5/g)?.length, 1);
  await ui.render('wallet-b');
  assert.doesNotMatch(ui.visible(), /Liverpool/);
  await ui.render(null);
  assert.doesNotMatch(ui.visible(), /Liverpool/);
  await ui.render('wallet-a');
  await ui.press('Remove Liverpool under 2.5');
  assert.doesNotMatch(ui.visible(), /Recent searches/);
  await ui.change('another query');
  await act(() => ui.field().onSubmitEditing());
  await ui.press('Clear search');
  await ui.press('Clear recent searches');
  assert.doesNotMatch(ui.visible(), /Recent searches/);
});

test('expanding a fixture removes a line that lost qualifying depth, even on a later page', async t => {
  setup(t, [fixture]);
  const first = (await page(criteria('Liverpool', 'Sports'))).groups[0];
  const stale = { ...first, expandedSource: false, lines: first.lines.slice(0, 1) };
  const other = { ...stale, id: '99', title: 'Other game' };
  const ui = await mounted(t, async (id, filters) => {
    assert.equal(id, first.id);
    assert.equal(filters.finder?.depth, '20');
    return { ...first, expandedSource: true, lines: [] };
  });
  await ui.change('Liverpool');
  await ui.press('Filters');
  await ui.press('Advanced');
  await ui.press('20+ shares');
  await ui.press('Show markets');
  await ui.tick();
  await act(async () => ui.pending.at(-1)!.resolve({ groups: [stale, other], cursor: 'next' }));
  await ui.press('View markets for Liverpool vs Everton');
  assert.doesNotMatch(ui.visible(), /Liverpool vs Everton/);
  assert.match(ui.visible(), /Other game/);
  await ui.press('Show more events');
  await act(async () => ui.pending.at(-1)!.resolve({ groups: [stale] }));
  assert.doesNotMatch(ui.visible(), /Liverpool vs Everton/);
  const updated = { ...first, expandedSource: true, lines: first.lines.slice(1) };
  assert.deepEqual(search.mergeSearchGroups([first], [updated]), [updated]);
});
