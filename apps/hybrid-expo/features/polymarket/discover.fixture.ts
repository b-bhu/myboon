import assert from 'node:assert/strict';
import { type TestContext } from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from './navigationSession.fixture';
import { finderFixture } from './catalog/marketFinder.fixture';
import * as directory from './catalog/moreDirectory';
import * as following from './catalog/following';
import * as civic from './catalog/civic';
import * as finder from './catalog/marketFinder';
import * as home from './catalog/discoverHome';
import * as session from './navigationSession';
import * as navigation from './polymarket.navigation';
import type { FeedItemMatch, FeedResponse } from './polymarket.types';

export function match(sport: string, home: string, away: string): FeedItemMatch {
  return {
    type: 'match', sport, slug: sport + '-' + home.toLowerCase(), title: home + ' vs ' + away,
    category: 'Sports', status: 'upcoming', active: true, tags: [], volume: 100,
    image: null, gameStartTime: null, startDate: null, endDate: null, teams: [],
    outcomes: [home, away].map(label => ({ label, price: .5 })),
  };
}

export const search = 'Search markets, teams, and leagues';

export const ROOT_NAV_ERROR = 'Attempted to navigate before mounting the Root Layout component. Ensure the Root Layout component is rendering a Slot, or other navigator on the first render.';
export const PROFILE = { pathname: '/', params: { openApp: 'polymarket' } };

export type SourceOptions = {
  searchApi?: typeof import('./catalog/search');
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
export async function mount(t: TestContext, preview = true, fetchFeed?: () => Promise<FeedResponse>, hourly?: object, options?: SourceOptions) {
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
      './catalog/search': options?.searchApi ?? { searchScopes: [], searchPage: async () => ({ groups: [] }) },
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
  const Route = f.load('../../app/markets/polymarket.tsx', {
    'expo-router': { useLocalSearchParams: () => entry ? { ...entry, competition: entry.league } : {} },
    '@/features/polymarket/PolymarketDiscoverScreen': { default: Screen, __esModule: true },
    '@/features/polymarket/PolymarketInspectionScreen': {},
    '@/features/polymarket/navigationSession': { isPolymarketPreviewEnabled: () => preview },
    '@/features/polymarket/polymarket.navigation': navigation,
  }).default;
  const render = () => React.createElement(Route);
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
