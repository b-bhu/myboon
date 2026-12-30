import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from './navigationSession.fixture';
import { finderFixture } from './catalog/marketFinder.fixture';
import * as directory from './catalog/moreDirectory';
import * as following from './catalog/following';
import * as civic from './catalog/civic';
import * as finder from './catalog/marketFinder';
import * as home from './catalog/discoverHome';
import { parsePreviewLink } from './catalog/previewInspection';
import * as session from './navigationSession';
import * as navigation from './polymarket.navigation';
import type { FeedItemMatch, FeedResponse } from './polymarket.types';

function match(sport: string, home: string, away: string): FeedItemMatch {
  return {
    type: 'match', sport, slug: sport + '-' + home.toLowerCase(), title: home + ' vs ' + away,
    category: 'Sports', status: 'upcoming', active: true, tags: [], volume: 100,
    image: null, gameStartTime: null, startDate: null, endDate: null, teams: [],
    outcomes: [home, away].map(label => ({ label, price: .5 })),
  };
}

const search = 'Search markets, teams, and leagues';

const ROOT_NAV_ERROR = 'Attempted to navigate before mounting the Root Layout component. Ensure the Root Layout component is rendering a Slot, or other navigator on the first render.';
const PROFILE = { pathname: '/', params: { openApp: 'polymarket' } };

type SourceOptions = {
  tags?: string[];
  fetch?: (tag: string) => Promise<home.Preview[]>;
  status?: 'live' | 'degraded';
  time?: number;
  fetchRound?: () => Promise<object>;
  ready?: boolean;
  failPush?: boolean;
  canGoBack?: boolean;
  entry?: { league: string; date: string | null; tab: string | null };
};
async function mount(t: TestContext, preview = true, fetchFeed?: () => Promise<FeedResponse>, hourly?: object, options?: SourceOptions) {
  session.resetNavigationSession();
  const f = navigationFixture();
  f.navigationReady = options?.ready ?? true;
  f.router.canGoBack = () => options?.canGoBack ?? true;
  const routes: unknown[] = [];
  let failPush = options?.failPush ?? false;
  f.router.back = () => { routes.push('caller'); };
  f.router.replace = href => { routes.push(['replace', href]); };
  const go = (href: unknown) => {
    if (!f.navigationReady) throw Error(ROOT_NAV_ERROR);
    if (failPush) throw Error('push failed');
    routes.push(href);
  };
  f.router.push = f.router.navigate = go;
  const items = [match('epl', 'Liverpool', 'Everton'), match('nba', 'Lakers', 'Celtics')];
  const profile = f.load('../../components/AppProfileButton.tsx');
  let tick: () => void = () => {};
  const clock = options?.time == null ? {} : {
    Date: class extends Date { static now() { return options.time!; } },
    setInterval: (callback: () => void) => { tick = callback; },
  };
  const polling = {
    useFocusedAppStateInterval(callback: (current: () => boolean) => void, _delay: number,
      settings: { runImmediately: boolean; resetKey?: string }) {
      const latest = React.useRef(callback);
      latest.current = callback;
      React.useEffect(() => {
        if (settings.runImmediately) latest.current(() => true);
      }, [settings.resetKey, settings.runImmediately]);
    },
  };
  const mapped = (matches: FeedItemMatch[]) => matches.map(item => ({
    ...item, id: item.slug, start: Date.now() + 3_600_000, verifiedAt: Date.now(),
    outcomes: item.outcomes.map(side => ({ ...side, asset: side.label })),
  }));
  const feed = {
    previewSources: (options?.tags ?? ['sports']).map(tag => ({ tag, sports: tag === 'sports', limit: 4 })),
    fetchPreviewSource: async ({ tag }: { tag: string }) => {
      if (options?.fetch) return options.fetch(tag);
      const response: FeedResponse = fetchFeed ? await fetchFeed() : { items, categories: ['Sports'] };
      return mapped(response.items.filter((item): item is FeedItemMatch => item.type === 'match'));
    },
    fetchTrendingPage: async (cursor?: string) => cursor
      ? { items: mapped([items[0], { ...match('mlb', 'Giants', 'Dodgers'), volume: 200 }]) }
      : { items: mapped(items), nextCursor: 'second' },
  };
  const searchModule = f.load('UniversalSearch.tsx', {
      ...finderFixture(f),
      '@/components/ui/ActionTray': f.load('../../components/ui/ActionTray/index.tsx'),
      './catalog/search': { searchScopes: [], searchPage: async () => ({ groups: [] }) },
      './polymarket.navigation': navigation,
    });
  const shell = f.load('PolymarketBrowseShell.tsx', {
      './navigationSession': session,
      '@/components/AppProfileButton': profile,
    });
  const storage = new Map<string, string>();
  const local = {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => { storage.set(key, value); },
  };
  const shared = {
    './CivicFeed': f.load('CivicFeed.tsx', {
      './catalog/civic': civic, './polymarket.navigation': navigation, '@/hooks/useFocusedAppStateInterval': polling,
    }),
    './catalog/following': { ...following, readPage: async () => ({ items: [] }) },
  };
  const preferences = f.load('Following.tsx', {
    ...shared, '@react-native-async-storage/async-storage': local,
    './catalog/sportsDirectory': { readCompetitions: async () => [] },
    '@/components/ui/ActionTray': f.load('../../components/ui/ActionTray/index.tsx'),
  });
  const more = f.load('MoreDirectory.tsx', {
    '@react-native-async-storage/async-storage': local,
    './catalog/moreDirectory': directory, './catalog/marketFinder': finder,
    './PolymarketBrowseShell': shell, './UniversalSearch': searchModule,
    './polymarket.navigation': navigation,
    '@/components/ui/ActionTray': f.load('../../components/ui/ActionTray/index.tsx'),
  });
  const Screen = f.load('PolymarketDiscoverScreen.tsx', {
    './catalog/discoverHome': home,
    './DiscoverCards': f.load('DiscoverCards.tsx', {
      './catalog/discoverHome': home, '@/lib/format': { formatUsdCompact: String },
    }),
    './useDiscoverFeed': f.load('useDiscoverFeed.ts', {
      './catalog/discoverHome': home, './catalog/feed': feed, '@/hooks/useFocusedAppStateInterval': polling,
    }),
    './UniversalSearch': searchModule,
    './MoreDirectory': more,
    './Following': preferences,
    './PersonalFeed': f.load('PersonalFeed.tsx', {
      ...shared, './Following': preferences, './PersonalActivity': { PersonalActivity: 'PersonalActivity' },
      './PolymarketBrowseShell': shell, '@/hooks/useFocusedAppStateInterval': polling,
    }),
    './catalog/marketFinder': finder,
    './navigationSession': session,
    './PolymarketBrowseShell': shell,
    '@/features/polymarket/polymarket.navigation': navigation,
    '@/components/AppProfileButton': profile,
    '@/components/ui/ActionTray': f.load('../../components/ui/ActionTray/index.tsx'),
    '@/features/discovery/DiscoveryBottomSheet': {
      DiscoveryBottomSheet: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
        visible ? children : null,
      DiscoverySheetCloseButton: 'CloseButton',
    },
    '@/features/discovery/DiscoverySearchField': { DiscoverySearchField: 'SearchField' },
    '@/features/discovery/DiscoveryStateCard': { DiscoveryStateCard: 'StateCard' },
    '@/features/polymarket/polymarket.api': {
      fetchFeaturedMarkets: fetchFeed ?? (async () => ({ items, categories: ['Sports'] })),
      fetchUpDownRounds: async () => ({ btc: { hourly: options?.fetchRound ? await options.fetchRound() : hourly ?? null } }),
      fetchUpDownHistory: async () => null,
    },
    './SportsHub': { SportsHub: ({ fallback }: { fallback: React.ReactNode }) => fallback },
    './PoliticsHub': { PoliticsHub: 'PoliticsHub' },
    './WorldHub': { WorldHub: 'WorldHub' },
    './CryptoHub': { CryptoHub: 'CryptoHub' },
    './usePolymarketMarketStream': { usePolymarketMarketStream: () => ({ prices: {}, closed: [], status: options?.status ?? 'live' }) },
    '@/hooks/useFocusedAppStateInterval': polling,
    '@/lib/format': { formatUsdCompact: String },
  }, clock).default;

  let tree!: ReactTestRenderer;
  let entry = options?.entry;
  const render = () => React.createElement(Screen, { preview, entry });
  await act(async () => {
    tree = create(render(), {
      createNodeMock: ({ props }) => ({
        label: (props as { accessibilityLabel?: string }).accessibilityLabel,
        scrollTo() {},
      }),
    });
  });
  t.after(async () => {
    await act(async () => tree.unmount());
    session.resetNavigationSession();
    assert.equal(f.hardwareBack(), false, 'Back listener leaked beyond the route');
  });

  function buttons(label: string | RegExp) {
    return tree.root.findAll(node => typeof node.type === 'string' && node.props.onPress
      && (typeof label === 'string' ? node.props.accessibilityLabel === label
        : label.test(node.props.accessibilityLabel ?? '')));
  }

  return {
    routes,
    buttons,
    fixture: f,
    focused: f.focused,
    stateCards: () => tree.root.findAll(node => String(node.type) === 'StateCard'),
    async tick() { await act(async () => tick()); },
    async rerender(next?: SourceOptions['entry']) {
      if (next !== undefined) entry = next;
      await act(async () => tree.update(render()));
    },
    async setReady(ready: boolean) {
      await act(async () => f.setNavigationReady(ready));
    },
    allowPush() { failPush = false; },
    async swipe(index: number) {
      const rail = tree.root.find(node => Boolean(node.props.onMomentumScrollEnd));
      await act(async () => rail.props.onMomentumScrollEnd({
        nativeEvent: { contentOffset: { x: rail.props.snapToInterval * index } },
      }));
    },
    async press(label: string | RegExp) {
      const button = buttons(label)[0];
      assert.ok(button, 'Expected control: ' + label);
      await act(async () => button.props.onPress({ currentTarget: button.instance }));
    },
    async setFocused(active: boolean) {
      f.screenFocused = active;
      await act(async () => tree.update(render()));
    },
    async refresh() {
      const list = tree.root.find(node => Boolean(node.props.refreshControl));
      await act(async () => list.props.refreshControl.props.onRefresh());
    },
    async switchWallet(wallet: string | null) {
      f.wallet = wallet;
      await act(async () => tree.update(render()));
    },
    async androidBack() {
      await act(async () => { assert.equal(f.hardwareBack(), true); });
    },
    activeTab() {
      return tree.root.find(node => typeof node.type === 'string'
        && node.props.accessibilityRole === 'tab' && node.props.accessibilityState?.selected)
        .props.accessibilityLabel;
    },
    searchFields: () => tree.root.findAll(node => typeof node.type === 'string' && node.props.onChangeText),
    weatherOpen() {
      return tree.root.findAll(node => typeof node.type === 'string'
        && node.props.accessibilityRole === 'header'
        && node.props.children === 'Weather & Climate').length > 0;
    },
  };
}

async function openWeather(ui: Awaited<ReturnType<typeof mount>>) {
  await ui.press('More');
  await ui.press('Browse Weather & Climate');
  assert.equal(ui.weatherOpen(), true);
}

test('More opens All markets and Back discards the draft before closing the finder', async t => {
  const ui = await mount(t);
  await ui.press('More');
  await ui.press('All markets');
  await ui.press('Filters');
  await ui.press('Tomorrow');
  await ui.androidBack();
  assert.equal(ui.buttons('Remove Tomorrow').length, 0);
  assert.equal(ui.buttons('Filters').length, 1);
  await ui.androidBack();
  assert.equal(ui.activeTab(), 'More');
  assert.equal(ui.focused.at(-1), 'All markets');
});

test('following a topic from More reaches Discover preferences without changing pins, Back returns to that topic', async t => {
  const ui = await mount(t);
  await ui.press('More');
  await ui.press('Pin Technology & AI');
  await ui.press('Technology & AI');
  await ui.press('Show AI rankings');
  await ui.press('Follow AI rankings, Technology');
  await ui.press('Yours');
  await ui.androidBack();
  assert.equal(ui.focused.at(-1), 'Yours');
  assert.ok(ui.buttons('Show AI rankings')[0].props.accessibilityState.selected);
  await ui.press('Discover');
  await ui.press('AI rankings');
  await ui.androidBack();
  assert.equal(ui.focused.at(-1), 'Following');
  await ui.press('Discover preferences');
  await ui.press('Unfollow AI rankings, Technology');
  await ui.androidBack();
  assert.equal(ui.focused.at(-1), 'Discover preferences');
  assert.equal(ui.buttons('AI rankings').length, 0);
  await ui.press('Technology & AI');
  assert.ok(ui.buttons('Follow AI rankings, Technology').length);
  assert.deepEqual(ui.routes, []);
});

test('More opens Calendar with UTC shortcuts, nested filter Back then focus return', async t => {
  const ui = await mount(t);
  await ui.press('More');
  await ui.press('Calendar');
  assert.equal(ui.buttons('Upcoming releases').length, 1);
  await ui.press('Filters');
  await ui.press('Expected result');
  await ui.androidBack();
  assert.equal(ui.buttons('Remove Expected result').length, 0);
  await ui.androidBack();
  assert.equal(ui.activeTab(), 'More');
  assert.equal(ui.focused.at(-1), 'Calendar');
});

test('visitor returns to the same league, then dismisses sheet, league, Sports and caller in order', async t => {
  const ui = await mount(t);
  assert.equal(ui.activeTab(), 'Discover');
  for (const name of ['Discover', 'Sports', 'Crypto', 'Politics', 'World', 'More']) {
    assert.equal(ui.buttons(name).length, 1);
  }
  await ui.press('Sports');
  await ui.press('All leagues Browse by league');
  await ui.press(/^Premier League\./);
  await ui.press('World');
  await ui.press('Sports');
  await ui.press('Sports');
  assert.equal(ui.activeTab(), 'Sports');
  assert.ok(ui.buttons(/^Liverpool versus Everton/).length);
  assert.equal(ui.buttons(/^Lakers versus Celtics/).length, 0);
  await ui.press(search);
  assert.equal(ui.searchFields().length, 1);
  await ui.androidBack();
  assert.equal(ui.searchFields().length, 0);
  assert.equal(ui.focused.at(-1), search);
  assert.equal(ui.buttons(/^Lakers versus Celtics/).length, 0);
  await ui.press('Back');
  assert.equal(ui.activeTab(), 'Sports');
  assert.ok(ui.buttons(/^Lakers versus Celtics/).length);
  await ui.androidBack();
  assert.equal(ui.activeTab(), 'Discover');
  assert.deepEqual(ui.routes, []);
  await ui.press('Back');
  assert.deepEqual(ui.routes, ['caller']);
});

test('a late response cannot displace the refreshed list or change the active destination', async t => {
  let finish!: (feed: FeedResponse) => void;
  const first = new Promise<FeedResponse>(resolve => { finish = resolve; });
  let calls = 0;
  const ui = await mount(t, true, async () => ++calls === 1 ? first : {
    items: [match('epl', 'Liverpool', 'Everton')], categories: ['Sports'],
  });
  await ui.press('Sports');
  await ui.refresh();
  assert.ok(ui.buttons(/^Liverpool versus Everton/).length);
  await act(async () => finish({ items: [match('nba', 'Lakers', 'Celtics')], categories: ['Sports'] }));
  assert.equal(ui.activeTab(), 'Sports');
  assert.ok(ui.buttons(/^Liverpool versus Everton/).length);
  assert.equal(ui.buttons(/^Lakers versus Celtics/).length, 0);
  assert.deepEqual(ui.routes, []);
});

test('switching account and signing out dismiss private sheets, profile opens the wallet view', async t => {
  const ui = await mount(t);
  await ui.switchWallet('owner-a');
  for (const next of ['owner-b', null]) {
    await ui.press(search);
    assert.equal(ui.searchFields().length, 1);
    await ui.switchWallet(next);
    assert.equal(ui.searchFields().length, 0);
  }
  assert.deepEqual(ui.routes, []);
  await ui.press('Open Polymarket profile');
  assert.deepEqual(JSON.parse(JSON.stringify(ui.routes)), [{ pathname: '/', params: { openApp: 'polymarket' } }]);
});

test('returning from a fixture route restores Sports and the invoking match', async t => {
  const ui = await mount(t);
  await ui.press('Sports');
  await ui.press(/^Liverpool versus Everton/);
  assert.deepEqual(ui.routes, [navigation.getPolymarketMarketHref('epl-liverpool')]);
  await ui.setFocused(false);
  await ui.setFocused(true);
  assert.equal(ui.activeTab(), 'Sports');
  assert.match(ui.focused.at(-1) ?? '', /^Liverpool versus Everton/);
});

test('preview off preserves legacy search and slug routing', async t => {
  const ui = await mount(t, false);
  assert.equal(ui.buttons('More').length, 0);
  await ui.press(/^Liverpool versus Everton/);
  assert.deepEqual(ui.routes, [navigation.getPolymarketMarketHref('epl-liverpool')]);
  await ui.press(search);
  assert.equal(ui.searchFields().length, 1);
});

test('a remounted destination keeps its own date, filters and anchor, ignoring stale owner updates', async () => {
  session.resetNavigationSession();
  let nav!: ReturnType<typeof session.useNavigationSession>;
  function Route({ wallet }: { wallet: string }) {
    nav = session.useNavigationSession(wallet);
    return null;
  }
  let tree!: ReactTestRenderer;
  const mountRoute = (wallet: string) => React.createElement(Route, { wallet });
  await act(async () => { tree = create(mountRoute('a')); });
  try {
    await act(async () => nav.select('Sports'));
    const fields = {
      localDate: '2027-01-10', segment: 'upcoming', filters: ['soccer'], league: 'epl',
      anchorId: 'liv', anchorIndex: 2, anchorOffset: 30, scrollY: 130, carouselId: 'btc',
    };
    await act(async () => nav.update(fields));
    await act(async () => nav.update({ league: null }));
    await act(async () => nav.enterLeague('nba'));
    await act(async () => { nav.back(); });
    assert.equal(nav.state.scrollY, fields.scrollY);
    assert.equal(nav.state.anchorId, fields.anchorId);
    await act(async () => nav.update({ league: 'epl' }));
    const oldUpdate = nav.update;
    await act(async () => nav.select('Crypto'));
    assert.deepEqual(nav.state.filters, []);
    await act(async () => tree.unmount());
    await act(async () => { tree = create(mountRoute('a')); });
    assert.equal(nav.destination, 'Crypto');
    await act(async () => nav.select('Sports'));
    assert.deepEqual(nav.state, { ...nav.state, ...fields });
    assert.equal(session.nearestAnchor(['liv', 'ars', 'eve'], nav.state.anchorId, nav.state.anchorIndex), 0);
    assert.equal(session.nearestAnchor(['ars', 'eve'], nav.state.anchorId, nav.state.anchorIndex), 1);
    await act(async () => tree.update(mountRoute('b')));
    await act(async () => oldUpdate({ league: 'epl' }));
    assert.equal(nav.destination, 'Discover');
    await act(async () => nav.select('Sports'));
    assert.equal(nav.state.league, null);
  } finally {
    await act(async () => tree.unmount());
    session.resetNavigationSession();
  }
});

test('a league entered directly from Discover returns to its original card', async t => {
  const ui = await mount(t);
  await ui.press(/^Premier League,/);
  assert.equal(ui.activeTab(), 'Sports');
  await ui.androidBack();
  assert.equal(ui.activeTab(), 'Discover');
  assert.match(ui.focused.at(-1) ?? '', /^Premier League,/);
});

test('the BTC card forwards the displayed round and both assets without selecting a side', async t => {
  const hourly = {
    slug: 'btc-updown-12345', conditionId: '0x' + '1'.repeat(64), clobTokenIds: ['20', '21'],
    endDate: new Date(Date.now() + 3600000).toISOString(), closed: false,
    currentPrice: 100, priceToBeat: 99, upPrice: .4, downPrice: .6,
  };
  const ui = await mount(t, true, undefined, hourly);
  await ui.press(/^Bitcoin one tap/);
  assert.deepEqual(JSON.parse(JSON.stringify(ui.routes)), [{
    pathname: '/markets/polymarket/inspect',
    params: { roundSlug: hourly.slug, conditionId: hourly.conditionId, upId: '20', downId: '21' },
  }]);
});

test('Discover paginates on demand, includes a featured fixture, dedupes and restores the caller', async t => {
  const ui = await mount(t);
  await ui.press('See all Trending predictions');
  assert.equal(ui.buttons(/^Liverpool versus Everton/).length, 1);
  assert.equal(ui.buttons(/^Giants versus Dodgers/).length, 0);
  await ui.press('Load more predictions');
  assert.equal(ui.buttons(/^Liverpool versus Everton/).length, 1);
  assert.equal(ui.buttons('Load more predictions').length, 0);
  await ui.press(/^Giants versus Dodgers/);
  assert.deepEqual(JSON.parse(JSON.stringify(ui.routes)), [{
    pathname: '/markets/polymarket/sport/[sport]/[slug]', params: { sport: 'mlb', slug: 'mlb-giants' },
  }]);
  await ui.androidBack();
  assert.equal(ui.buttons('See all Trending predictions').length, 1);
  assert.equal(ui.focused.at(-1), 'See all Trending predictions');
  assert.equal(ui.buttons(/^Giants versus Dodgers/).length, 0);
});

test('accessible paging and swipe preserve the chosen slide on refresh', async t => {
  const hourly = {
    slug: 'btc-updown-12345', conditionId: '0x' + '1'.repeat(64), clobTokenIds: ['20', '21'],
    endDate: new Date(Date.now() + 3600000).toISOString(), closed: false,
    currentPrice: 100, priceToBeat: null, upPrice: .4, downPrice: .6,
  };
  const ui = await mount(t, true, undefined, hourly);
  assert.equal(ui.buttons(/Official price to beat Unavailable/).length, 1);
  const active = () => ui.buttons(/^Show featured market/).map(b => b.props.accessibilityState.selected);
  assert.deepEqual(active(), [true, false]);
  await ui.press('Show featured market 2 of 2');
  await ui.refresh();
  assert.deepEqual(active(), [false, true]);
  await ui.swipe(0);
  assert.deepEqual(active(), [true, false]);
  await ui.press('All matches NBA');
  assert.equal(ui.activeTab(), 'Sports');
  await ui.press('Back');
  assert.equal(ui.activeTab(), 'Discover');
  assert.equal(ui.focused.at(-1), 'All matches NBA');
});

test('one failed source leaves successful questions clickable and retry only reloads the failed tag', async t => {
  const calls: string[] = [];
  const ui = await mount(t, true, undefined, undefined, {
    tags: ['sports', 'politics'],
    fetch: async tag => {
      calls.push(tag);
      if (tag === 'sports') {
        if (calls.filter(c => c === tag).length === 1) throw Error('offline');
        return [];
      }
      return [{
        id: 'q', type: 'binary', title: 'A political question', category: 'Politics',
        slug: 'vote-ends-2027-12-31', volume: 10, outcomes: [
          { label: 'Yes', price: 0.5, asset: '10' }, { label: 'No', price: null, asset: '11' },
        ],
      }];
    },
  });
  assert.equal(ui.stateCards()[0].props.title, 'Some markets unavailable');
  await ui.press(/^A political question.*No Unavailable/);
  assert.deepEqual(JSON.parse(JSON.stringify(ui.routes)), [{
    pathname: '/markets/polymarket/market/[slug]', params: { slug: 'vote-ends-2027-12-31' },
  }]);
  await act(async () => ui.stateCards()[0].props.retry.onPress());
  assert.deepEqual(calls, ['sports', 'politics', 'sports']);
  assert.equal(ui.stateCards().length, 0);
});

test('outage and empty catalog have distinct states', async t => {
  let attempt = 0;
  const ui = await mount(t, true, undefined, undefined, {
    fetch: async () => {
      if (!attempt++) throw Error('offline');
      return [];
    },
  });
  assert.equal(ui.stateCards()[0].props.title, 'Markets unavailable');
  await act(async () => ui.stateCards()[0].props.retry.onPress());
  assert.equal(ui.stateCards()[0].props.title, 'No active markets');
  assert.equal(ui.buttons(/^Show featured/).length, 0);
});

test('disconnect suppresses verified scores on Discover and retains the market in Sports', async t => {
  const options: SourceOptions = { status: 'live', fetch: async () => [{
    id: '55', slug: 'epl-liverpool', type: 'match', sport: 'epl', category: 'Sports',
    title: 'Liverpool vs Everton', status: 'live', score: '2-1', period: '2H',
    volume: 150, start: Date.now() - 10_000, verifiedAt: Date.now(), outcomes: [
      { label: 'Liverpool', asset: '1', price: .6 }, { label: 'Everton', asset: '2', price: .4 },
    ],
  }] };
  const ui = await mount(t, true, undefined, undefined, options);
  assert.equal(ui.buttons(/^Liverpool.*Live.*2-1/).length, 1);
  options.status = 'degraded';
  await ui.rerender();
  assert.equal(ui.buttons(/^Liverpool.*Live/).length, 0);
  await ui.press('Sports');
  assert.equal(ui.buttons(/^Liverpool.*Status unavailable/).length, 1);
  options.status = 'live';
  await ui.rerender();
  assert.equal(ui.buttons(/^Liverpool.*Live.*2-1/).length, 1);
});

test('hourly expiry retires the entire old target and never redirects the previously opened round', async t => {
  const boundary = Date.parse('2027-01-01T12:00:00Z');
  const round = (id: number, endDate: number) => ({
    slug: 'btc-updown-' + id, conditionId: '0x' + String(id).repeat(64), clobTokenIds: [id + '0', id + '1'],
    endDate: new Date(endDate).toISOString(), closed: false, currentPrice: 100,
    priceToBeat: id === 1 ? 99 : null, upPrice: .4, downPrice: .6,
  });
  let calls = 0;
  const options = {
    time: boundary - 1,
    fetchRound: async () => ++calls === 1 ? round(1, boundary) : round(2, boundary + 3_600_000),
  };
  const ui = await mount(t, true, undefined, undefined, options);
  await ui.press(/^Bitcoin one tap/);
  options.time = boundary;
  await ui.tick();
  assert.equal(calls, 2);
  assert.equal(ui.buttons(/Official price to beat Unavailable/).length, 1);
  assert.equal(ui.routes.length, 1);
  await ui.press(/^Bitcoin one tap/);
  const routes = ui.routes as { params: { roundSlug: string } }[];
  assert.deepEqual(routes.map(r => r.params.roundSlug), ['btc-updown-1', 'btc-updown-2']);
});

test('a whole fixture with a missing quote opens a neutral, verified read-only summary', async t => {
  const ui = await mount(t, true, undefined, undefined, {
    fetch: async () => [{
      id: '77', type: 'match', sport: 'epl', inspectFixture: true, category: 'Sports', slug: 'epl-liv-eve',
      title: 'Liverpool vs Everton', status: 'upcoming', volume: 10, start: Date.now() + 10_000,
      verifiedAt: Date.now(), outcomes: [
        { label: 'Liverpool', asset: '11', price: null }, { label: 'Everton', asset: '12', price: 0.4 },
      ],
    }],
  });
  await ui.press(/^Liverpool.*Unavailable/);
  const route = JSON.parse(JSON.stringify(ui.routes[0]));
  assert.deepEqual(route, {
    pathname: '/markets/polymarket/inspect', params: { previewEventId: '77', fixtureSlug: 'epl-liv-eve' },
  });
  const f = navigationFixture();
  const Screen = f.load('PolymarketInspectionScreen.tsx', {
    '@/components/AppProfileButton': { AppProfileButton: 'Profile' },
    './BinaryQuestion': { BinaryQuestion: 'Binary' },
    './components/EventOutcomeLadder': { GroupedOutcomeLadder: 'Grouped' },
    './catalog/details': {},
    './inspection': {
      parsePreviewLink,
      inspectPreview: async (link: unknown) => {
        assert.deepEqual(link, route.params);
        return { eventTitle: 'Liverpool vs Everton', marketTitle: 'Winner', outcome: 'Liverpool / Everton', status: 'Open' };
      },
    },
    './navigationSession': { isPolymarketPreviewEnabled: () => true },
    './polymarket.navigation': navigation,
  }).PolymarketInspectionScreen;
  let summary!: ReactTestRenderer;
  await act(async () => { summary = create(React.createElement(Screen, { params: route.params })); });
  try {
    assert.match(JSON.stringify(summary.toJSON()), /Liverpool \/ Everton/);
    assert.match(JSON.stringify(summary.toJSON()), /View only/);
  } finally {
    await act(async () => summary.unmount());
  }
});

test('a cold Weather avatar tap waits for root readiness and then opens Profile once', async t => {
  const ui = await mount(t, true, undefined, undefined, { ready: false, canGoBack: false });
  await openWeather(ui);
  await ui.press('Open Polymarket profile');
  await ui.press('Open Polymarket profile');
  assert.deepEqual(ui.routes, []);
  assert.equal(ui.weatherOpen(), true);
  await ui.setReady(true);
  assert.deepEqual(JSON.parse(JSON.stringify(ui.routes)), [PROFILE]);
  assert.equal(ui.routes.some(route => Array.isArray(route) && route[0] === 'replace'), false);
  assert.equal(ui.weatherOpen(), true);
});

test('repeated Profile taps do not stack and Back restores Weather', async t => {
  const ui = await mount(t);
  await openWeather(ui);
  await ui.press('Open Polymarket profile');
  await ui.press('Open Polymarket profile');
  assert.deepEqual(JSON.parse(JSON.stringify(ui.routes)), [PROFILE]);
  await ui.setFocused(false);
  await ui.setFocused(true);
  assert.equal(ui.weatherOpen(), true);
  await ui.press('Open Polymarket profile');
  assert.equal(ui.routes.length, 2);
});

test('a failed Profile push stays on Weather and a later tap retries', async t => {
  const ui = await mount(t, true, undefined, undefined, { failPush: true });
  await openWeather(ui);
  await ui.press('Open Polymarket profile');
  assert.deepEqual(ui.routes, []);
  assert.equal(ui.weatherOpen(), true);
  ui.allowPush();
  await ui.press('Open Polymarket profile');
  assert.deepEqual(JSON.parse(JSON.stringify(ui.routes)), [PROFILE]);
  assert.equal(ui.weatherOpen(), true);
});

test('leaving Weather before readiness cannot reopen the queued Profile intent', async t => {
  const ui = await mount(t, true, undefined, undefined, { ready: false });
  await openWeather(ui);
  await ui.press('Open Polymarket profile');
  await ui.androidBack();
  assert.equal(ui.weatherOpen(), false);
  await ui.setReady(true);
  assert.deepEqual(ui.routes, []);
});

test('replacing the session before readiness cannot reopen the queued Profile intent', async t => {
  const ui = await mount(t, true, undefined, undefined, { ready: false });
  await openWeather(ui);
  await ui.press('Open Polymarket profile');
  await ui.switchWallet('other');
  await ui.setReady(true);
  assert.deepEqual(ui.routes, []);
});

test('a competing league link before readiness drops the queued Profile intent', async t => {
  const ui = await mount(t, true, undefined, undefined, { ready: false });
  await openWeather(ui);
  await ui.press('Open Polymarket profile');
  await ui.rerender({ league: 'epl', date: null, tab: 'matches' });
  await ui.setReady(true);
  assert.deepEqual(ui.routes, []);
  assert.equal(ui.activeTab(), 'Sports');
});

test('warm link and ordinary entry still open Profile when account data is unavailable', async t => {
  for (const canGoBack of [true, false]) {
    const ui = await mount(t, true, undefined, undefined, { canGoBack });
    await ui.switchWallet(null);
    await openWeather(ui);
    await ui.press('Open Polymarket profile');
    assert.deepEqual(JSON.parse(JSON.stringify(ui.routes)), [PROFILE]);
    assert.equal(ui.weatherOpen(), true);
  }
});

test('320px rail with scaled text keeps core destinations and wallet-local pins across Back', async t => {
  const ui = await mount(t);
  await ui.press('More');
  for (const id of directory.categories) await ui.press('Pin ' + directory.directory[id].name);
  for (const label of session.destinations) assert.equal(ui.buttons(label).length, 1);
  await ui.press('Technology & AI');
  assert.equal(ui.activeTab(), 'Technology & AI');
  await ui.press('Show AI rankings');
  await ui.press('Open This weekend');
  assert.equal(ui.buttons('Remove AI rankings').length, 1);
  assert.ok(ui.buttons('This weekend').some(item => item.props.accessibilityState?.selected));
  await ui.androidBack();
  assert.ok(ui.buttons('Show AI rankings')[0].props.accessibilityState.selected);
  await ui.press('Manage pins');
  await ui.press('Move first Technology & AI');
  await ui.androidBack();
  assert.equal(ui.activeTab(), 'Technology & AI');
  await ui.press('Unpin Technology & AI');
  assert.equal(ui.activeTab(), 'More');
  await ui.press('Sports');
  await ui.press('More');
  assert.ok(ui.buttons('Show AI rankings')[0].props.accessibilityState.selected);
  await ui.androidBack();
  assert.ok(ui.buttons('Browse Technology & AI').length);
  await ui.switchWallet('other');
  assert.equal(ui.buttons('Finance & Business').length, 0);
  await ui.switchWallet(null);
  assert.equal(ui.buttons('Finance & Business').length, 1);
  assert.equal(ui.buttons('Technology & AI').length, 0);
});
