import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from '../navigationSession.fixture';
import * as nav from '../polymarket.navigation';
import { client } from './client';
import * as home from './discoverHome';
import * as competition from './competition';
import { previewFor } from './feed';
import { inspectPreview } from './previewInspection';
import * as directory from './sportsDirectory';
import type { Match } from './model';

const now = Date.parse('2027-01-07T12:00:00Z');
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
function league(id: number, sport: string, name: string, series = id * 100, tags = '1') {
  return { id, sport, name, series: String(series), tags, image: '', ordering: 'home', resolution: '' };
}
const epl = league(1, 'epl', 'Premier League');
const nba = league(2, 'nba', 'NBA');
const atp = league(3, 'atp', 'Open');
const cricket = league(4, 'crint', 'International cricket');
const regional = league(5, 'cup', 'Open', 500, '1,100350,999');
const unmapped = league(6, 'winter', 'Winter Cup');
const inventory = [epl, nba, atp, cricket, regional, unmapped, { ...epl, id: 7, sport: 'prem' },
  league(8, 'doubles', 'Doubles', 300, '1,864')];

function line(id: number, outcomes: string[]) {
  return {
    id: String(id), question: 'Will candidate ' + id + ' win?', slug: 'line-' + id, version: 'v2',
    active: true, closed: false, acceptingOrders: true, conditionId: '0x' + String(id).padStart(64, '0'),
    outcomes, positionIds: [String(id * 10), String(id * 10 + 1)], clobTokenIds: ['901', '902'],
    outcomePrices: ['0.6', '0.4'],
  };
}

function game(id: number, sport: typeof epl, minute: number, names: string[], changes: object = {}) {
  const title = names[0] + ' vs. ' + names.at(-1);
  const three = names.length === 3;
  const markets = (three ? names : ['']).map((name, i) => ({
    ...line(id * 10 + i, three ? ['Yes', 'No'] : names), groupItemTitle: name,
    sportsMarketType: 'moneyline', gameStartTime: at(minute),
  }));
  return {
    id: String(id), slug: sport.sport + '-game-' + id + '-2027-01-07', title, sport, series: [{ id: sport.series }],
    active: true, closed: false, live: minute <= 0, markets, ...changes,
  };
}
const derby = game(10, epl, -50, ['Liverpool', 'Draw', 'Everton'], { score: '2-1', period: '2H' });
const spurs = game(11, epl, -40, ['Tottenham', 'Draw', 'Newcastle']);
const heat = game(12, nba, -30, ['Heat', 'Bulls']);
const open = game(13, atp, -20, ['Adams', 'Smith'], { slug: 'open-semi-final' });
const testMatch = game(14, cricket, -10, ['Australia', 'Draw', 'New Zealand']);
const outright = {
  id: '60', title: 'Winter Cup champion', active: true, closed: false, sport: unmapped,
  series: [{ id: '600' }], markets: [61, 62, 63, 64].map(id => line(id, ['No', 'Yes'])),
};

async function read(events: object[]) {
  const sdk = createPublicClient({ fetch: async () => Response.json({ events }) });
  return (await sdk.listEvents({ closed: 'any' }).firstPage()).items;
}

async function competitions() {
  const sdk = createPublicClient({ fetch: async () => Response.json(inventory) });
  return directory.competitionsFrom(await sdk.listSports());
}

test('SDK inventory works without games or logos and distinguishes same-name and shared-series competitions', async t => {
  const sdk = createPublicClient({ fetch: async () => Response.json(inventory) });
  t.mock.method(client, 'listSports', sdk.listSports);
  const rows = await directory.readCompetitions();
  assert.equal(rows.length, 7);
  assert.deepEqual(directory.directorySports(rows, []), ['Football', 'Cricket', 'Tennis', 'Basketball', 'Other sports']);
  assert.equal(directory.competitionFor(rows, 'prem'), directory.competitionFor(rows, 'epl'));
  assert.equal(directory.competitionFor(rows, 'winter')?.name, 'Winter Cup');
  assert.equal(directory.competitionFor(rows, 'cup')?.sport, 'Football');
  assert.equal(directory.competitionFor(rows, 'winter')?.image, undefined);
  const named = rows.filter(item => item.name === 'Open');
  assert.equal(new Set(named.map(item => item.key)).size, 2);
  const [match] = await read([open]);
  assert.equal(directory.eventInCompetition(match, directory.competitionFor(rows, 'atp')!), true);
  assert.equal(directory.eventInCompetition(match, directory.competitionFor(rows, 'doubles')!), false);
  assert.equal(directory.eventInCompetition(match, directory.competitionFor(rows, 'cup')!), false);
});

test('scoped SDK request retains its cursor across an empty page and rejects unrelated fixtures and children', async t => {
  const requests: URL[] = [];
  const sdk = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push(url);
    return Response.json(requests.length === 1
      ? { events: [heat, { ...open, parentEventId: 12 }], next_cursor: 'next-page' }
      : { events: [open] });
  } });
  t.mock.method(client, 'listEvents', sdk.listEvents);
  const scope = { competition: directory.competitionFor(await competitions(), 'atp') };
  const { signal } = new AbortController();
  const first = await directory.sportsPage('Live now', scope, new Date(now), signal);
  assert.deepEqual(first.events, []);
  assert.ok(first.cursor);
  const second = await directory.sportsPage('Live now', scope, new Date(now), signal, first.cursor);
  assert.equal(requests[1].searchParams.get('after_cursor'), 'next-page');
  assert.equal(requests[1].searchParams.get('series_id'), '300');
  assert.equal(requests[1].searchParams.get('live'), 'true');
  assert.deepEqual(second.events.map(row => row.id), ['13']);
  assert.equal(second.cursor, undefined);
  const basketball = await directory.sportsPage('Starting soon', { sport: 'Basketball' }, new Date(now), signal);
  assert.equal(requests[2].searchParams.get('tag_slug'), 'basketball');
  assert.equal(requests[2].searchParams.get('start_time_min'), at(0));
  assert.deepEqual(basketball.events, []);
});

test('diverse previews, scoped order, pending settlements, unknown schedules and outright questions are distinct', async () => {
  const events = await read([
    heat, spurs, derby, testMatch, open, outright,
    game(21, epl, 50, ['A', 'B']), game(22, epl, 15, ['C', 'D']), game(23, atp, 90, ['E', 'F']),
    { ...derby, id: '30', ended: true, closedTime: at(-5) },
    { ...spurs, id: '31', closed: true, closedTime: at(-1), gameStatus: 'FT' },
    { ...spurs, id: '34', closed: true, closedTime: at(-1), gameStatus: 'In Progress' },
    { ...heat, id: '32', live: false }, { ...heat, id: '33', live: false, markets: [{ ...heat.markets[0], gameStartTime: undefined }] },
  ]);
  const ids = (section: directory.Section | 'Schedule', diverse = false) =>
    directory.sectionEvents(events, section, now, diverse).map(event => event.id);
  assert.deepEqual(ids('Live now', true).slice(0, 3), ['10', '12', '13']);
  assert.deepEqual(ids('Live now'), ['10', '11', '12', '13', '14']);
  assert.deepEqual(ids('Starting soon', true), ['22', '23', '21']);
  assert.deepEqual(ids('Starting soon'), ['22', '21', '23']);
  assert.deepEqual(ids('Results'), ['31', '30']);
  assert.deepEqual(ids('Schedule').sort(), ['32', '33', '34']);
  assert.deepEqual(ids('Tournaments'), ['60']);
});

type Page = directory.SportsPage;
const page = (events: Match[] = [], cursor?: string): Page =>
  ({ events, cursor: cursor as Page['cursor'], observed: now });

async function mount(t: TestContext, sportsPage: typeof directory.sportsPage, liveUpdates: object[] = []) {
  const f = navigationFixture();
  const calls: unknown[] = [];
  f.router.push = href => { calls.push(href); };
  const timers = new Map<number, (active: () => boolean) => void>();
  const live = createPublicClient({ fetch: async () => Response.json({ events: liveUpdates }) });
  const catalog = { ...directory, sportsPage, readCompetitions: competitions };
  const clock = { Date: class extends Date { static now() { return now; } } };
  const hook = f.load('useSportsDirectory.ts', {
    './catalog/sportsDirectory': catalog,
    './catalog/catalog': { listCatalogEvents: live.listEvents },
    '@/hooks/useFocusedAppStateInterval': {
      useFocusedAppStateInterval: (cb: () => void, delay: number) => timers.set(delay, cb),
    },
  }, clock);
  let refresh!: () => void;
  const browse = {
    BrowseRows: ({ rows, onRefresh }: { rows: { id: string; content: React.ReactNode }[]; onRefresh: () => void }) => {
      refresh = onRefresh;
      return rows.map(row => React.createElement(React.Fragment, { key: row.id }, row.content));
    },
  };
  const screen = f.load('CompetitionScreen.tsx', {
    './catalog/competition': { ...competition, readMatchday: async () => [] },
    './catalog/sportsDirectory': catalog, './PolymarketBrowseShell': browse,
    '@/components/ui/ActionTray': { ActionTray: 'Calendar' },
  }, clock);
  const cards = f.load('DiscoverCards.tsx', { './catalog/discoverHome': home, '@/lib/format': { formatUsdCompact: String } });
  const { SportsHub } = f.load('SportsHub.tsx', {
    'react-native': {
      Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator', ScrollView: 'ScrollView', View: 'View',
      Text: 'Text', TextInput: 'TextInput', StyleSheet: { create: (v: unknown) => v },
    },
    './catalog/sportsDirectory': catalog, './useSportsDirectory': hook,
    './catalog/discoverHome': home, './catalog/feed': { previewFor }, './DiscoverCards': cards, './polymarket.navigation': nav,
    './CompetitionScreen': screen, './PolymarketBrowseShell': browse,
  }, clock);
  const { useNavigationSession } = f.load('navigationSession.ts') as typeof import('../navigationSession');
  let session!: ReturnType<typeof useNavigationSession>;
  let focus: unknown;
  function Host() {
    session = useNavigationSession(null);
    React.useLayoutEffect(() => { session.select('Sports'); }, []);
    return React.createElement(SportsHub, {
      bottom: 0, session, remember: (ref: React.RefObject<unknown>) => { focus = ref.current; },
    });
  }
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(React.createElement(Host), {
      createNodeMock: node => (node.props as { children?: { props?: { children?: string } } }).children?.props?.children ?? {},
    });
  });
  t.after(async () => { await act(async () => tree.unmount()); });
  const labels = () => tree.root.findAll(n => String(n.type) === 'Pressable' && !!n.props.onPress)
    .map(n => ({ name: n.props.accessibilityLabel ?? n.props.children?.props?.children, press: n.props.onPress }));
  const press = (name: string) => act(async () => {
    const row = labels().find(item => item.name === name) ?? labels().find(item => item.name?.startsWith?.(name));
    assert.ok(row, name);
    row.press();
  });
  return {
    calls, press, labels: () => labels().map(row => row.name as string),
    visible: () => JSON.stringify(tree.toJSON()), focus: () => focus,
    tick: () => act(async () => { await timers.get(45_000)!(() => true); }),
    back: () => act(async () => { session.back(); }),
    refresh: () => act(async () => { await refresh(); }),
    find: () => tree.root.findByProps({ accessibilityLabel: 'Find a league' }).props,
    session: () => session,
  };
}

test('three varied live cards, neutral Draw and actual fallback fixture links stay read-only', async t => {
  const events = await read([derby, spurs, { ...heat, markets: [{ ...heat.markets[0], outcomePrices: [] }] }, open, testMatch]);
  const ui = await mount(t, async section => page(section === 'Live now' ? events : []));
  const cards = () => ui.labels().filter(label => label?.includes(' versus '));
  assert.equal(cards().length, 3);
  assert.match(cards()[0], /Liverpool versus Everton.*2-1.*Draw 60%/);
  assert.match(cards()[1], /Heat versus Bulls.*Unavailable/);
  assert.match(cards()[2], /Adams versus Smith/);
  await ui.press('Liverpool versus');
  assert.deepEqual(ui.calls[0], nav.getPolymarketMarketHref(derby.slug));
  await ui.press('Adams versus');
  const link = { previewEventId: open.id, fixtureSlug: open.slug };
  assert.deepEqual(JSON.parse(JSON.stringify(ui.calls[1])), { pathname: '/markets/polymarket/inspect', params: link });
  const exact = createPublicClient({ fetch: async () => Response.json(open) });
  assert.equal((await inspectPreview(link, exact))?.outcome, 'Adams / Smith');
  await ui.press('All live events');
  assert.equal(cards().length, 5);
  assert.match(cards()[4], /Australia versus New Zealand.*Draw 60%/);
  assert.doesNotMatch(ui.visible(), /Buy |Confirm order/);
});

test('a tournament without games opens the exact fourth question and Back restores directory text and position', async t => {
  const events = await read([outright]);
  const ui = await mount(t, async (section, scope) =>
    page(section === 'Tournaments' && scope.competition?.code === 'winter' ? events : []));
  await ui.press('More sports');
  assert.ok(ui.labels().includes('Other sports'));
  await ui.press('Browse leagues');
  assert.equal(ui.labels().filter(s => s?.startsWith('Open ')).length, 2);
  await act(async () => ui.find().onChangeText('winter'));
  await act(async () => ui.session().update({ scrollY: 120 }));
  await ui.press('Winter Cup');
  assert.equal(ui.session().state.league, 'series-600');
  await ui.press('View all 4');
  await ui.press('Will candidate 64 win?');
  assert.match(String(ui.focus()), /candidate 64/);
  assert.deepEqual(ui.calls[0], nav.getPolymarketInspectionHref({
    rootEventId: '60', eventId: '60', marketId: '64', assetId: '641', version: 'v2',
    conditionId: outright.markets[3].conditionId, side: 'no',
  }));
  await ui.back();
  assert.equal(ui.find().value, 'winter');
  assert.equal(ui.session().state.scrollY, 120);
});

test('late requests cannot leak between sports and retry only reissues the affected section or page', async t => {
  const [football, player, second] = await read([derby, open, game(19, atp, -1, ['Lee', 'Kim'])]);
  const requests: string[] = [];
  let resolve!: (result: Page) => void;
  let old!: AbortSignal;
  let failFirst = true;
  let failMore = true;
  const ui = await mount(t, async (section, scope, _anchor, signal, cursor) => {
    requests.push([scope.sport, section, cursor].join(':'));
    if (section !== 'Live now') return page();
    if (scope.sport === 'Football') {
      old = signal;
      return new Promise<Page>(done => { resolve = done; });
    }
    if (scope.sport !== 'Tennis') return page();
    if (!cursor && failFirst) { failFirst = false; throw Error('unavailable'); }
    if (!cursor) return page([player], 'next');
    if (failMore) { failMore = false; throw Error('offline'); }
    return page([player, second]);
  });
  await ui.press('Football');
  await ui.press('Tennis');
  assert.ok(old.aborted);
  await act(async () => resolve(page([football])));
  assert.doesNotMatch(ui.visible(), /Liverpool/);
  assert.ok(ui.labels().includes('Browse leagues'));
  const before = requests.length;
  await ui.press('Retry live now');
  await ui.press('All live events');
  assert.equal(ui.session().state.filters[0], 'Tennis');
  await ui.press('Load more');
  assert.match(ui.visible(), /Adams versus Smith.*Status unavailable/);
  assert.match(ui.visible(), /Last update may be out of date/);
  await ui.press('Retry live now');
  assert.deepEqual(requests.slice(before), ['Tennis:Live now:', 'Tennis:Live now:next', 'Tennis:Live now:next']);
  assert.equal(ui.labels().filter(name => name?.includes('Adams versus Smith')).length, 1);
  assert.match(ui.visible(), /Lee versus Kim/);
  await ui.back();
  assert.equal(ui.session().state.filters[0], 'Tennis');
});

test('automatic refresh keeps page two and pull-to-refresh promotes just-finished matches before settlement', async t => {
  const [first, second] = await read([derby, spurs]);
  const updates: object[] = [derby, spurs];
  let done = false;
  const ui = await mount(t, async (section, _scope, _anchor, _signal, cursor) =>
    section !== 'Live now' ? page() : cursor ? page([second]) : page(done ? [second] : [first], 'next'), updates);
  await ui.press('All live events');
  await ui.press('Load more');
  assert.match(ui.visible(), /Tottenham versus Newcastle/);
  await ui.tick();
  assert.match(ui.visible(), /Tottenham versus Newcastle/);
  await ui.back();
  done = true;
  updates[0] = { ...derby, ended: true, live: false, closed: false };
  await ui.refresh();
  assert.match(ui.visible(), /Results.*Liverpool vs\. Everton.*Finished/);
});
