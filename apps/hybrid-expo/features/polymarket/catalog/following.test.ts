import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { createPublicClient } from '@polymarket/client';
import * as nav from '../navigationSession';
import { navigationFixture } from '../navigationSession.fixture';
import * as routes from '../polymarket.navigation';
import * as civic from './civic';
import * as data from './following';
import * as activity from './personalActivity';
import type { Competition } from './sportsDirectory';
import { calendarGroup } from './universalSearch';

const league: Competition = {
  key: 'series-10188', sport: 'Football', code: 'epl', aliases: ['epl'], name: 'Premier League',
  seriesId: 10188, sharedSeries: false, titleTags: [306],
};
const epl = data.leagueFollow(league);
const ai = data.sourceTopic('Technology', 'AI')!;
const business = data.sourceTopic('Finance', 'Business')!;
const earning = data.sourceTopic('Finance', 'Earnings')!;
const fixtures = [
  { id: '10', title: 'Tech conference', tags: ['ai', 'business'] },
  { id: '11', title: 'Liverpool vs Everton', tags: ['sports'], series: [{ id: '10188' }] },
  { id: '12', title: 'Trade pact', tags: ['politics', 'geopolitics', 'trade'] },
  { id: '13', title: 'Weather', tags: ['weather', 'milan'], series: [{ id: '11343', slug: 'milan-daily-weather' }] },
  { id: '14', title: 'Milan', tags: ['sports', 'milan'] },
].map(({ id, tags, ...event }) => ({
  ...event, id, active: true, closed: false,
  tags: tags.map((slug, index) => ({ id: slug === 'milan' ? '100896' : String(index + 1),
    slug, label: slug === 'milan' ? 'Milan' : slug })),
  markets: [{ id: id + '1', question: 'Question ' + id, active: true, closed: false,
    acceptingOrders: true, version: 'v2', conditionId: '0x' + id.padStart(64, '0'), outcomes: ['Yes', 'No'],
    clobTokenIds: ['45', '46'], positionIds: [id + '81', id + '82'], outcomePrices: ['0.7', '0.3'] }],
}));
async function sample() {
  const sdk = createPublicClient({ fetch: async () => Response.json({ events: fixtures }) });
  return (await sdk.listEvents().firstPage()).items;
}
const store = () => {
  const rows = new Map<string, string>();
  return {
    rows,
    async getItem(key: string) { return rows.get(key) ?? null; },
    async setItem(key: string, raw: string) { rows.set(key, raw); },
  };
};

test('SDK identities support league, overlapping topic and city membership without loose team matches', async () => {
  const items = await sample();
  const [city] = data.weatherCities(items);
  assert.deepEqual(city, { id: '100896', name: 'Milan', type: 'city' });
  const sources = data.feedSources([epl, ai, business, earning, city], [league]);
  const reads = new Map(sources.map(source => [source.key, { page: { items }, at: 1000 }]));
  assert.deepEqual(sources.map(s => s.filters), [
    { seriesIds: [10188] }, { tagIds: [306], excludeTagIds: [100639] },
    { tagSlug: 'ai' }, { tagSlug: 'business' }, { tagSlug: 'earnings' }, { tagIds: [100896] },
  ]);
  const rows = data.followedEvents(sources, reads, 1020);
  assert.deepEqual(rows.map(r => r.group.id), ['11', '10', '13']);
  assert.equal(rows.some(r => r.stale), false);
  assert.equal(data.followedEvents(sources, reads, 100000).every(row => row.stale), true);
  const civicSources = [data.sourceTopic('Politics', 'Geopolitics')!, data.sourceTopic('World', 'Trade & sanctions')!];
  for (const scope of ['Politics', 'World'] as const) {
    const matching = civicSources.filter(item => data.inPersonalView(item, scope));
    assert.equal(matching.length, 1);
    assert.ok(data.feedSources(matching, [])[0].matches(items[2]));
  }
  assert.equal(data.inPersonalView(city, 'More'), true);
  assert.equal(data.inPersonalView(city, 'Politics'), false);
});

test('updates are isolated by profile, serialize writes, skip invalid entries and allow failed changes to retry', async () => {
  const storage = store();
  const original = storage.setItem;
  let resume!: () => void;
  storage.setItem = async (key, raw) => {
    if (key.endsWith('wallet:a') && !raw.includes('Business')) await new Promise<void>(ok => { resume = ok; });
    await original(key, raw);
  };
  const a = data.setFollow(storage, 'A', epl, true);
  const b = data.setFollow(storage, 'a', business, true);
  const after = data.readFollows(storage, 'a');
  await data.setFollow(storage, 'B', ai, true);
  await data.setFollow(storage, null, earning, true);
  resume();
  await Promise.all([a, b]);
  assert.deepEqual(await after, [epl, business]);
  assert.deepEqual(await data.readFollows(storage, 'b'), [ai]);
  assert.deepEqual(await data.readFollows(storage, null), [earning]);
  storage.setItem = async () => { throw Error('full'); };
  await assert.rejects(data.setFollow(storage, 'a', epl, false));
  assert.deepEqual(await data.readFollows(storage, 'A'), [epl, business]);
  storage.setItem = original;
  assert.deepEqual(await data.setFollow(storage, 'a', epl, false), [business]);
  assert.deepEqual(await data.setFollow(storage, 'a', epl, false), [business]);
  assert.deepEqual(data.validFollows([null, epl, epl, { ...ai, name: 'Old label' },
    { ...epl, type: 'team' }, { ...ai, id: 'Technology:removed' }, { ...epl, id: 'name' }]), [epl, ai]);
  assert.ok([...storage.rows.keys()].every(key => key.startsWith('myboon:polymarket:follows:v1:')));
});

async function wallet() {
  const items = await sample();
  const event = items[2];
  const market = event.markets[0];
  const ids = ['1281', '1282'];
  const positions = ids.map(asset => ({ conditionId: market.conditionId!, proxyWallet: '0xA', asset, size: 3 }));
  const snapshot = { positions, address: '0xA', summary: {} };
  const orders = ['a', 'b'].map(id => ({ id, market: market.conditionId!, asset_id: ids[1], side: 'BUY',
    status: 'LIVE', original_size: '5', size_matched: '3', price: '0.3' }));
  const direct = { ...market, events: [{ id: event.id }] };
  const reads = { events: new Map([[event.id, event]]),
    markets: new Map([[market.conditionId!, direct as typeof market]]) };
  return { snapshot, orders, reads, event, market };
}

test('two held sides, separate orders and a save remain exact and category-scoped after unfollow', async () => {
  const { snapshot, orders, reads, market, event } = await wallet();
  const topic = data.sourceTopic('Politics', 'Geopolitics')!;
  const storage = store();
  await data.setFollow(storage, 'A', topic, true);
  const pending = data.setFollow(storage, 'A', topic, false);
  const items = activity.walletActivity('0xa', snapshot, [...orders, orders[1]]);
  assert.deepEqual(await pending, []);
  const target = calendarGroup(event, 'Politics', new Date())!.lines[0].choices[1].target!;
  const save = activity.savedActivity([{ kind: 'outcome', at: 7, category: 'Politics', label: 'No', target,
    baseline: null, title: event.title!, question: market.question! }]);
  const all = [...items, ...save];
  assert.deepEqual(activity.walletActivity('0xb', snapshot, orders), []);
  for (const scope of ['Discover', 'Politics', 'World'] as const) {
    const result = activity.personalRows(all, scope, reads);
    assert.equal(result.incomplete, false);
    assert.deepEqual(result.rows.map(row => row.key), ['held:1281', 'held:1282', 'order:a', 'order:b', 'save:121']);
    assert.deepEqual(result.rows.map(row => row.target.side), ['yes', 'no', 'no', 'no', 'no']);
    assert.deepEqual(result.rows[2].target, target);
  }
  assert.deepEqual(activity.personalRows(all, 'More', reads).rows, []);
  assert.equal(activity.personalRows([{ ...items[0], asset: '46' }], 'World', reads).incomplete, true);
  assert.deepEqual(activity.personalRows([{ ...save[0], target: { ...target, version: 'v1' } }], 'Politics', reads).rows, []);
});

const empty = () => null;
function setup() {
  const f = navigationFixture();
  const polling = { useFocusedAppStateInterval() {} };
  const controls = f.load('CivicFeed.tsx', {
    './catalog/civic': civic, './polymarket.navigation': routes, '@/hooks/useFocusedAppStateInterval': polling,
  });
  const storage = store();
  const following = f.load('Following.tsx', {
    '@react-native-async-storage/async-storage': storage, './catalog/following': data,
    './catalog/sportsDirectory': { readCompetitions: async () => [league] }, './CivicFeed': controls,
    '@/components/ui/ActionTray': { ActionTray: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
      visible ? children : null },
  });
  return { f, controls, storage, following, polling };
}

function buttons(tree: ReactTestRenderer) {
  const button = (label: string) => tree.root.findAll(n => n.type === ('Pressable' as never) &&
    n.props.accessibilityLabel === label)[0];
  const press = (label: string) => act(async () => { assert.ok(button(label), label); button(label).props.onPress(); });
  return { button, press };
}

test('mounted source and preferences share one follow, restore on Back, and reject late hydration after wallet switch', async t => {
  const { following, storage } = setup();
  const { useFollowing, FollowingBar, DiscoverPreferences, FollowLeague } = following;
  let session!: ReturnType<typeof nav.useNavigationSession>;
  const read = storage.getItem;
  let release!: () => void;
  storage.getItem = async key => {
    if (key.endsWith('wallet:first')) {
      await new Promise<void>(ok => { release = ok; });
      return JSON.stringify([earning]);
    }
    return read(key);
  };
  function Host({ owner }: { owner: string | null }) {
    const model = useFollowing(owner, true);
    session = nav.useNavigationSession(owner);
    return React.createElement(React.Fragment, null, React.createElement(FollowingBar, { model, session }),
      React.createElement(DiscoverPreferences, { model }), React.createElement(FollowLeague, { model, competition: league }));
  }
  const render = (owner: string | null) => React.createElement(Host, { owner });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(render('first')); });
  t.after(async () => { await act(async () => tree.unmount()); nav.resetNavigationSession(); });
  await act(async () => tree.update(render('second')));
  const { button, press } = buttons(tree);
  await press('Follow Premier League, League');
  await press('Discover preferences');
  await act(async () => release());
  assert.equal(button('Unfollow Earnings, Finance'), undefined);
  await press('Unfollow Premier League, League');
  assert.deepEqual(await data.readFollows(storage, 'second'), []);
  await press('Topics');
  await press('Follow AI, Technology');
  assert.deepEqual(await data.readFollows(storage, 'second'), [ai]);
  await act(async () => session.update({ scrollY: 540, anchorId: 'following', anchorOffset: 8 }));
  await press('AI');
  assert.equal(session.state.personal?.only, data.followKey(ai));
  await act(async () => { session.back(); });
  assert.equal(session.state.anchorId, 'following');
  assert.equal(session.state.scrollY, 540);
  await act(async () => tree.update(render(null)));
  assert.equal(button('Unfollow AI, Technology'), undefined);
  assert.equal(button('AI'), undefined);
});

test('mounted failed topic retries in isolation and drops a late read after a scope change', async t => {
  const { f, controls, polling, following } = setup();
  const events = await sample();
  const calls: string[] = [];
  let release!: () => void;
  const rows = ({ rows }: { rows: { id: string; content: React.ReactNode }[] }) =>
    rows.map(row => React.createElement(React.Fragment, { key: row.id }, row.content));
  const { PersonalFeed } = f.load('PersonalFeed.tsx', {
    './CivicFeed': controls, './Following': following, './PersonalActivity': { PersonalActivity: empty },
    './PolymarketBrowseShell': { BrowseRows: rows }, '@/hooks/useFocusedAppStateInterval': polling,
    './catalog/following': { ...data, readPage: async ({ tagSlug }: { tagSlug: string }) => {
      calls.push(tagSlug);
      if (tagSlug === 'business' && calls.filter(key => key === tagSlug).length === 1) throw Error('offline');
      if (tagSlug === 'earnings') await new Promise<void>(ok => { release = ok; });
      return { items: [events[0]] };
    } },
  });
  const render = (items: data.Follow[]) => React.createElement(PersonalFeed as React.ComponentType<Record<string, unknown>>, {
    model: { items, wallet: null }, scope: 'More', session: { state: {} }, remember() {},
  });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(render([ai, business, earning])); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const { button, press } = buttons(tree);
  assert.ok(button('Inspect Question 10, No, 30%'));
  await press('Couldn’t load Business. Retry');
  assert.deepEqual(calls, ['ai', 'business', 'earnings', 'business']);
  await act(async () => tree.update(render([data.sourceTopic('Technology', 'Compute')!])));
  await act(async () => release());
  assert.equal(button('Inspect Question 10, No, 30%'), undefined);
  assert.match(JSON.stringify(tree.toJSON()), /No matches in the loaded events/);
});

test('mounted account keeps distinct open orders and held sides, rejects late prior-owner reads and opens exact No', async t => {
  const { f, controls } = setup();
  const { reads, orders, snapshot, event } = await wallet();
  let resume!: () => void;
  let delay = true;
  let signer = '0x1';
  const pushes: unknown[] = [];
  f.router.push = route => pushes.push(route);
  const { PersonalActivity } = f.load('PersonalActivity.tsx', {
    '@react-navigation/native': { useIsFocused: () => true },
    './CivicFeed': controls, './polymarket.navigation': routes,
    './WatchSave': { useWatchlist: () => ({ items: [] }) },
    './catalog/personalActivity': { ...activity, readActivityEvents: async () => {
      if (delay) await new Promise<void>(resolve => { resume = resolve; });
      return reads;
    } },
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({
      signer: { descriptor: { address: signer } }, isReady: true, polygonAddress: signer,
      client: { account: { wallet: '0xA', signer } }, tradingAddress: '0xA',
    }) },
    '@/features/portfolio/polymarket/usePolymarketPortfolioData': { usePolymarketPortfolioData: () => ({
      portfolio: snapshot, openOrders: orders, ordersKnown: true, ordersFresh: true, positionsFresh: true,
      activityFreshness: { loading: false, stale: false },
    }) },
  });
  const render = () => React.createElement(PersonalActivity as React.ComponentType<Record<string, unknown>>,
    { wallet: '0x1', scope: 'Politics', remember() {} });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(render()); });
  t.after(async () => { await act(async () => tree.unmount()); });
  signer = '0x2';
  await act(async () => tree.update(render()));
  await act(async () => resume());
  assert.equal(tree.toJSON(), null);
  signer = '0x1';
  delay = false;
  await act(async () => tree.update(render()));
  const links = tree.root.findAllByType('Pressable' as never);
  assert.equal(links.length, 4);
  await act(async () => links[3].props.onPress());
  const no = calendarGroup(event, 'Politics', new Date())!.lines[0].choices[1].target!;
  assert.deepEqual(pushes, [routes.getPolymarketInspectionHref(no)]);
});
