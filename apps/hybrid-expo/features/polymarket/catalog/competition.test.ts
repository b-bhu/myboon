import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from '../navigationSession.fixture';
import { client } from './client';
import * as schedule from './competition';
import { competitionRows, competitionSelection, fixture, localDay, midnight, readMatchday, shiftDay } from './competition';
import * as sports from './sportsDirectory';
import { competitionFor, competitionsFrom, eventInCompetition, sportsPage, type Section } from './sportsDirectory';
import type { Match } from './model';
import type { useNavigationSession } from '../navigationSession';

const now = Date.parse('2027-03-14T16:00:00Z');
const time = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
const league = {
  id: 2, series: '10188', sport: 'epl', name: 'Premier League', tags: '1,82,306,100639,100350',
  image: '', resolution: '', ordering: 'home',
};
const leagueRows = [
  league, { ...league, id: 3, series: '55', sport: 'efl', name: 'Other', tags: '1,82,777,100350' },
];

function raw(id: number, start: number | null, changes: object = {}) {
  const date = start == null ? undefined : time(start);
  return {
    id: String(id), slug: 'epl-game-' + id, title: 'Fixture ' + id, active: true, closed: false,
    startTime: date, endDate: time(18), series: [{ id: '10188' }], sport: league,
    markets: [{ id: String(1000 + id), question: 'Who wins?', sportsMarketType: 'moneyline',
      gameStartTime: date, active: true, closed: false, acceptingOrders: true, version: 'v2',
      conditionId: '0x' + String(id).padStart(64, '0'), outcomes: ['First', 'Second'], positionIds: ['100', '101'] }],
    ...changes,
  };
}
const title = {
  id: '659518', title: 'EPL: 2027 Champion', tags: [{ id: '306', slug: 'EPL' }, { id: '100350', slug: 'soccer' }],
  active: true, closed: false, markets: [{ ...raw(30, null).markets[0],
    question: 'Will Liverpool win the league?', outcomes: ['No', 'Yes'], sportsMarketType: undefined }],
};
async function directory() {
  const sdk = createPublicClient({ fetch: async () => Response.json(leagueRows) });
  return competitionsFrom(await sdk.listSports());
}
async function matches(...events: object[]) {
  return (await createPublicClient({ fetch: async () => Response.json({ events }) }).listEvents().firstPage()).items;
}
function eastern(t: TestContext) {
  const before = process.env.TZ;
  process.env.TZ = 'America/New_York';
  t.after(() => { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; });
}

test('competition aliases refer to the same series and an EPL tag-only title never admits a shared or conflicting tag', async t => {
  const all = await directory();
  const epl = competitionFor(all, 'epl')!;
  assert.equal(competitionFor(all, 'series-10188'), epl);
  assert.deepEqual(epl.titleTags, [306]);
  assert.equal(competitionFor(all, 'missing'), undefined);
  const events = [title, { ...title, id: '2', tags: [{ id: '82' }] },
    { ...title, id: '3', series: [{ id: '55' }] }, { ...title, id: '4', sport: leagueRows[1] }];
  const urls: URL[] = [];
  const sdk = createPublicClient({ fetch: async input => {
    urls.push(new URL(input instanceof Request ? input.url : input));
    return Response.json({ events });
  } });
  t.mock.method(client, 'listEvents', sdk.listEvents);
  const page = await sportsPage('Tournaments', { competition: epl }, new Date(now), new AbortController().signal);
  assert.equal(urls[0].searchParams.get('tag_id'), '306');
  assert.equal(urls[0].searchParams.has('series_id'), false);
  assert.deepEqual(page.events.map(e => e.id), ['659518']);
  const rows = competitionRows(page.events, now);
  assert.equal(competitionSelection(rows, now).tab, 'Season markets');
  assert.deepEqual(competitionSelection(rows, now, '2027-03-15', 'Matches'), {
    date: '2027-03-15', tab: 'Matches', supported: ['Matches', 'Season markets'],
  });
  assert.equal(sports.tournamentTarget(rows.titles[0], rows.titles[0].markets[0])?.assetId, '101');
  assert.equal(eventInCompetition(page.events[0], competitionFor(all, 'efl')!), false);
});

test('real local day bounds span spring and autumn DST, with dedupe, parent recovery and exact next matchday', async t => {
  eastern(t);
  const epl = competitionFor(await directory(), 'epl')!;
  const urls: URL[] = [];
  const second = raw(40, 11.99);
  const sdk = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    urls.push(url);
    if (url.searchParams.has('id')) return Response.json({ events: [raw(39, 3)] });
    if (!url.searchParams.has('start_time_max')) return Response.json({ events: [raw(70, 72), raw(71, 22)] });
    if (url.searchParams.has('after_cursor')) return Response.json({ events: [
      second, raw(41, 12), raw(42, 4, { parentEventId: 39 }), raw(43, 5, { series: [{ id: '55' }] }),
    ] });
    return Response.json({ events: [raw(37, -11.01), raw(38, -11), second], next_cursor: 'second' });
  } });
  t.mock.method(client, 'listEvents', sdk.listEvents);
  const signal = new AbortController().signal;
  const day = await readMatchday(epl, '2027-03-14', false, signal, now);
  assert.equal(urls[0].searchParams.get('start_time_min'), '2027-03-14T05:00:00.000Z');
  assert.equal(urls[0].searchParams.get('start_time_max'), '2027-03-15T03:59:59.999Z');
  assert.equal(urls[0].searchParams.get('closed'), 'any');
  assert.equal(urls[1].searchParams.get('after_cursor'), 'second');
  assert.deepEqual(day.map(e => e.id), ['38', '39', '40']);
  const next = await readMatchday(epl, '2027-03-14', true, signal, now);
  assert.equal(next[0].id, '71');
  assert.equal(urls.at(-1)!.searchParams.get('start_time_min'), '2027-03-15T04:00:00.000Z');
  const fall = '2027-11-07';
  assert.equal(midnight(shiftDay(fall, 1))!.getTime() - midnight(fall)!.getTime(), 25 * 3_600_000);
  assert.equal(midnight('2027-02-29'), null);
  assert.equal(schedule.dateLabel('2027-03-15', now), 'Tomorrow');
  assert.equal(schedule.dateLabel('2027-03-15', now + 13 * 3_600_000), 'Today');
});

test('multi-day defaults, unconfirmed times, fixtures without moneylines and actual finish order stay independent', async t => {
  eastern(t);
  const events = await matches(
    raw(10, -52, { live: true, sport: { ...league, sport: 'crint', name: 'Test cricket' } }),
    raw(11, 4), raw(12, 6, { gameStatus: 'Postponed' }), raw(13, null),
    raw(14, -3, { markets: [{ ...raw(14, -3).markets[0], closed: true }] }),
    raw(15, -4, { ended: true, score: '3-1', finishedTimestamp: time(-1) }),
    raw(16, -8, { closed: true, finishedTimestamp: time(-6), closedTime: time(-0.2) }),
    raw(17, 1, { gameId: 82, markets: [{ ...raw(17, 1).markets[0], sportsMarketType: 'totals' }] }),
    title,
  );
  const rows = competitionRows([...events, events[0]], now);
  assert.equal(competitionSelection(rows, now).date, localDay(now - 52 * 3_600_000));
  assert.deepEqual(rows.results.map(g => g.event.id), ['15', '16']);
  assert.equal(rows.results[1].event.schedule.finishedAt, time(-6));
  assert.deepEqual(rows.unconfirmed.map(g => g.event.id), ['14', '12', '13']);
  assert.equal(rows.unconfirmed[1].status, 'Postponed');
  assert.ok(Number.isNaN(rows.unconfirmed[2].start), 'trading deadline never becomes kickoff');
  assert.deepEqual(rows.games.filter(g => g.status === 'Scheduled').map(g => g.event.id), ['17', '11']);
  assert.equal(competitionSelection(rows, now, '2027-04-05', 'matches').date, '2027-04-05');
  assert.equal(competitionSelection(rows, now, undefined, 'season').tab, 'Season markets');
  assert.equal(competitionSelection(competitionRows(events.slice(5, 7), now), now).tab, 'Results');
  assert.equal(competitionSelection(competitionRows([events[2]], now), now).tab, 'Matches');
  assert.equal(fixture(events[3], now)?.status, 'Unconfirmed');
});

test('trading closure or archival cannot turn an unverified game into a final result', async t => {
  eastern(t);
  const competition = competitionFor(await directory(), 'epl')!;
  const events = [
    raw(20, -6, { closed: true, gameStatus: 'In Progress', closedTime: time(-1) }),
    raw(21, -5, { archived: true }),
    raw(22, -4, { closed: true }),
    raw(23, -3, { closed: true, gameStatus: 'FT' }),
    raw(24, -2, { closed: true, finishedTimestamp: time(1) }),
  ];
  const sdk = createPublicClient({ fetch: async () => Response.json({ events }) });
  t.mock.method(client, 'listEvents', sdk.listEvents);
  const day = await readMatchday(competition, '2027-03-14', false, new AbortController().signal, now);
  const rows = competitionRows(day, now);
  assert.deepEqual(rows.results.map(game => game.event.id), ['23']);
  assert.deepEqual(rows.unconfirmed.map(game => game.event.id), ['20', '21', '22', '24']);
  assert.equal(rows.unconfirmed.every(game => game.status === 'Unconfirmed'), true);
  assert.equal(sports.eligibleFor(rows.unconfirmed[1].event, {}), false);
});

type Pending = {
  day: string; next: boolean; signal: AbortSignal;
  resolve: (items: Match[]) => void; reject: (error: Error) => void;
};
async function mount(t: TestContext, events: Match[], selected: string) {
  const f = navigationFixture();
  const calls: unknown[] = [];
  f.router.push = href => { calls.push(href); };
  const reads: Pending[] = [];
  let refresh!: () => void;
  const { CompetitionScreen } = f.load('CompetitionScreen.tsx', {
    './catalog/competition': { ...schedule, readMatchday: (_: unknown, day: string, next: boolean, signal: AbortSignal) =>
      new Promise<Match[]>((resolve, reject) => reads.push({ day, next, signal, resolve, reject })) },
    './catalog/sportsDirectory': sports,
    './PolymarketBrowseShell': {
      BrowseRows: ({ rows, onRefresh }: { rows: { id: string; content: React.ReactNode }[]; onRefresh: () => void }) => {
        refresh = onRefresh;
        return rows.map(row => React.createElement(React.Fragment, { key: row.id }, row.content));
      },
    },
    '@/components/ui/ActionTray': { ActionTray: ({ children }: { children: React.ReactNode }) => children },
  }, { Date: class extends Date { static now() { return now; } } }) as typeof import('../CompetitionScreen');
  const nav = f.load('navigationSession.ts') as typeof import('../navigationSession');
  const epl = competitionFor(await directory(), 'epl')!;
  const hub = { events, now, pages: Object.fromEntries(sports.sections.map((section: Section) =>
    [section, { observed: now, events: [] }])), refresh() {}, competition: epl, directory: [epl],
    failed: false, async load() {}, retryDirectory() {} };
  let session!: ReturnType<typeof useNavigationSession>;
  function Host() {
    session = nav.useNavigationSession(null);
    React.useLayoutEffect(() => session.enterLeague('epl', selected, 'matches'), []);
    if (!session.state.league) return null;
    return React.createElement(CompetitionScreen, {
      session, competition: epl, hub, remember() {}, bottom: 0,
      card: (event: Match) => React.createElement('Card', { title: event.title }),
    });
  }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Host)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const press = (label: string) => act(async () => {
    const button = tree.root.findAll(node => String(node.type) === 'Pressable' &&
      (node.props.accessibilityLabel === label || node.findAll(child => child.props.children === label).length > 0))[0];
    assert.ok(button, label);
    button.props.onPress();
  });
  return { calls, reads, press, session: () => session, visible: () => JSON.stringify(tree.toJSON()),
    refresh: () => act(async () => refresh()) };
}

test('rapid date edits ignore late results, next-day recovery and stale retry retain user choice and exact result link', async t => {
  eastern(t);
  const [undated, scheduled, result, past, championship] = await matches(raw(1, null), raw(2, 1),
    raw(3, -7, { ended: true, score: '2-1' }), raw(4, 52), title);
  const ui = await mount(t, [undated, scheduled, result, championship], '2027-03-14');
  assert.equal(ui.reads[0].day, '2027-03-14');
  await ui.press('Tomorrow');
  assert.equal(ui.reads[0].signal.aborted, true);
  await act(async () => ui.reads[1].resolve([]));
  await act(async () => ui.reads[0].resolve([past]));
  assert.match(ui.visible(), /No matches on this day/);
  assert.match(ui.visible(), /Time or status unconfirmed/);
  assert.doesNotMatch(ui.visible(), /Fixture 4/);
  await ui.press('View next matchday');
  assert.equal(ui.reads[2].next, true);
  await act(async () => ui.reads[2].resolve([past]));
  assert.equal(ui.reads[3].day, '2027-03-16');
  await act(async () => ui.reads[3].resolve([past]));
  await ui.refresh();
  await act(async () => ui.reads[4].reject(Error('failed')));
  assert.match(ui.visible(), /Fixture 4/);
  assert.match(ui.visible(), /out of date/);
  await ui.press('Retry matchday');
  await act(async () => ui.reads[5].resolve([past]));
  await ui.press('Calendar');
  await ui.press('2027-03-14');
  assert.equal(ui.reads[6].day, '2027-03-14');
  await ui.press('Results');
  assert.ok(ui.reads[6].signal.aborted);
  assert.match(ui.visible(), /Awaiting settlement/);
  await act(async () => ui.session().update({ scrollY: 210 }));
  await ui.press('Fixture 3');
  assert.deepEqual(JSON.parse(JSON.stringify(ui.calls[0])), {
    pathname: '/markets/polymarket/inspect', params: { previewEventId: '3', fixtureSlug: 'epl-game-3' },
  });
  assert.equal(ui.session().state.scrollY, 210);
  await ui.press('Season markets');
  assert.match(ui.visible(), /EPL: 2027 Champion/);
  await ui.press('Matches');
  assert.equal(ui.session().state.localDate, '2027-03-14');
  await act(async () => { ui.session().back(); });
  assert.equal(ui.session().destination, 'Discover');
});

test('a complete day read can confirm a result before the directory poll and keep a single exact fixture', async t => {
  eastern(t);
  const [playing, finished] = await matches(raw(80, -1, { live: true }),
    raw(80, -1, { ended: true, score: '2-1', finishedTimestamp: time(-0.1) }));
  const ui = await mount(t, [playing], '2027-03-14');
  await act(async () => ui.reads[0].resolve([finished]));
  assert.match(ui.visible(), /Awaiting settlement/);
  assert.equal(ui.visible().match(/Fixture 80/g)?.length, 1);
  await ui.press('Results');
  assert.match(ui.visible(), /2-1/);
  await ui.press('Fixture 80');
  assert.equal(JSON.parse(JSON.stringify(ui.calls[0])).params.previewEventId, '80');
});
