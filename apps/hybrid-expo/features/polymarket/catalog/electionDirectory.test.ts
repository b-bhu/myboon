import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { inspectMarket } from '../inspection';
import { navigationFixture } from '../navigationSession.fixture';
import type { useNavigationSession } from '../navigationSession';
import * as navigation from '../polymarket.navigation';
import { client } from './client';
import * as civic from './civic';
import * as elections from './electionDirectory';
import * as politics from './politicsHub';

const tags = (...labels: string[]) => labels.map((slug, i) => ({ id: String(i + 1), label: slug, slug }));
const now = Date.parse('2026-12-12T13:00:00Z');
const signal = new AbortController().signal;
const active = { active: true, closed: false };
const cutoff = '2098-06-11T22:00:00Z';
function question(n: number, name: string, extra = {}) {
  return {
    ...active, id: String(n), slug: 'q-' + n, question: 'Will ' + name + ' win?', groupItemTitle: name,
    acceptingOrders: true, negRisk: true, version: 'v2', conditionId: '0x' + String(n).padStart(64, '0'),
    outcomes: ['Yes', 'No'], outcomePrices: ['0.32', '0.68'], endDate: cutoff,
    positionIds: [n + '1', n + '2'], clobTokenIds: [n + '3', n + '4'], ...extra,
  };
}
const france = {
  ...active, id: '100', tags: tags('politics', 'elections', 'france', 'main-election'),
  title: 'French presidential election', description: 'Only the elected candidate wins.', negRisk: true,
  eventDate: '2098-06-10', startDate: '2020-05-02T20:00:00Z', volume: '3700',
  markets: [
    question(11, 'A'), question(12, 'B', { outcomes: ['No', 'Yes'], outcomePrices: ['0.29', '0.71'] }),
    question(13, 'C', { active: false, closed: true, outcomePrices: ['1', '0'] }),
    question(14, 'D', { active: false, closed: true, resolutionStatus: 'resolved', outcomePrices: ['0', '1'] }),
    question(15, 'Placeholder', { active: false }),
  ],
};
const independent = {
  ...active, id: '101', parentEventId: 100, title: 'Election questions', tags: tags('france'),
  markets: [
    question(21, 'Turnout', { negRisk: false, question: 'Turnout above 60%?', endDate: '2098-06-09T14:00:00Z' }),
    question(22, 'Majority', { negRisk: false, question: 'Majority by July?', endDate: '2098-07-01T01:00:00Z' }),
    question(23, 'Runoff', { negRisk: false, question: 'Will there be a runoff?', endDate: null }),
  ],
};
const india = {
  ...active, id: '102', title: 'India general election', tags: tags('elections', 'india'),
  eventDate: '2098-04-01', volume: '300', markets: [question(31, 'Party', { version: 'v1', negRisk: false })],
};
const us = {
  ...active, id: '103', title: 'Senate control', tags: tags('us-politics', 'elections', 'midterms'),
  volume: '50', markets: [question(41, 'Party', { endDate: '2097-04-01T12:00:00Z', negRisk: false })],
};

function sdk() {
  return createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/events/keyset') {
      const id = url.searchParams.get('parent_event_id');
      if (id) {
        assert.equal(url.searchParams.get('closed'), 'any');
        return Response.json({ events: id === '100' ? [independent, us] : [] });
      }
      return Response.json({ events: [france, india, us] });
    }
    const event = [france, independent, india, us].find(item => url.pathname === '/events/' + item.id);
    assert.ok(event);
    return Response.json(event);
  } });
}

async function rows() {
  const result = await sdk().listEvents({ tagSlug: 'elections', closed: 'any' }).firstPage();
  return civic.civicEvents(result.items, now);
}

test('country, office, date and volume apply to canonical contests, not listing dates or trading cutoffs', async () => {
  const [fr, ind, mid] = await rows();
  assert.equal(elections.electionRace({ ...fr, event: { ...fr.event, title: 'Vice President nomination' } }).office, 'Vice president');
  assert.equal(elections.electionRace({ ...fr, event: { ...fr.event, title: 'President and Vice-President' } }).office, undefined);
  const events = [mid, fr, ind, fr];
  const ids = (r: ReturnType<typeof elections.electionDirectory>) => r.races.map(item => item.row.event.id);
  const directory = elections.electionDirectory(events);
  assert.deepEqual(ids(directory), ['102', '100', '103']);
  assert.deepEqual(directory.offices, ['President', 'Senate']);
  assert.equal(directory.races[0].office, undefined);
  assert.equal(directory.races[2].date, null);
  assert.equal(directory.spotlight?.row.event.id, '100');
  assert.deepEqual(ids(elections.electionDirectory(events, undefined, undefined, 'By volume')), ['100', '102', '103']);
  assert.deepEqual(ids(elections.electionDirectory(events, 'US', 'Senate')), ['103']);
  assert.deepEqual(ids(elections.electionDirectory(events, 'FR', 'Senate')), []);
  assert.deepEqual(ids(elections.electionDirectory(events, 'IN')), ['102']);
  const bad = { ...fr, event: { ...fr.event, schedule: {
    ...fr.event.schedule, eventDate: '2098-02-30' as typeof fr.event.schedule.eventDate,
  } } };
  assert.equal(elections.electionDate(bad), null);
  const v1 = directory.races[0].lines[0].yes!.target!;
  assert.equal(v1.assetId, '313');
  assert.equal(v1.version, 'v1');
  const combos = { ...fr, tags: new Set(['elections', 'midterm-combos']) };
  assert.equal(elections.electionDirectory([combos]).spotlight, undefined);
  const thresholds = { ...fr, group: { ...fr.group, title: 'House Turnout' } };
  assert.equal(elections.electionRace(thresholds).slate, false);
  assert.equal(elections.electionRace({ ...ind, event: {
    ...ind.event, display: { ...ind.event.display, electionType: 'Parliamentary' },
  } }).office, 'Parliament');
});

test('French slate preserves real probabilities, verified statuses, reversed sides and #1646 question identities', async () => {
  const source = sdk();
  const row = (await elections.readElection('100', signal, source))!;
  const race = elections.electionRace(row);
  assert.equal(race.slate, true);
  assert.deepEqual(race.lines.map(l => l.name), ['B', 'A', 'C', 'D']);
  assert.deepEqual(race.lines.map(l => elections.electionStatus(l.line)),
    ['Trading', 'Trading', 'Closed, awaiting resolution', 'Resolution confirmed']);
  assert.deepEqual(race.lines.slice(0, 2).map(l => l.yes?.probability), [.71, .32]);
  const target = race.lines[0].yes!.target!;
  assert.equal(target.assetId, '122');
  assert.equal(target.side, 'no');
  const detail = (await inspectMarket(target, undefined, source))!.binary!;
  assert.equal(detail.initial, 'no');
  assert.equal(detail.grouped?.groups[0].exclusive, true);
  assert.equal(detail.grouped?.groups[0].lines.length, 4);
  const group = detail.grouped?.groups[0];
  assert.equal(group?.lines.find(line => line.key === detail.grouped?.selected)?.label, 'B');
  const child = await elections.electionChildren(row, signal, source);
  assert.deepEqual(child.map(item => item.event.id), ['101']);
  const questions = elections.electionRace(child[0]);
  assert.equal(questions.slate, false);
  assert.deepEqual(questions.lines.map(l => l.line.closeTime),
    [Date.parse('2098-06-09T14:00:00Z'), Date.parse('2098-07-01T01:00:00Z'), NaN]);
  const turnout = questions.lines[0].yes!.target!;
  assert.equal(turnout.rootEventId, '100');
  assert.equal(turnout.eventId, '101');
  const independentDetail = (await inspectMarket(turnout, undefined, source))!.binary!.grouped!;
  assert.equal(independentDetail.eventId, '101');
  assert.equal(independentDetail.groups[1].exclusive, false);
  const scheduled = politics.politicsAgenda([row], now);
  assert.deepEqual(scheduled[0].group.lines.find(l => l.id === '100:12')?.choices, race.lines[0].line.choices);
});

test('elections read includes closed contracts and advances the real SDK cursor without changing politics', async t => {
  const seen: string[] = [];
  const source = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    const tag = url.searchParams.get('tag_slug');
    seen.push(tag + ':' + url.searchParams.get('closed') + ':' + (url.searchParams.get('after_cursor') ?? ''));
    return Response.json(url.searchParams.has('after_cursor') ? { events: [us] } :
      { events: [france], next_cursor: 'next' });
  } });
  t.mock.method(client, 'listEvents', source.listEvents);
  const first = await civic.civicPage('elections', undefined, signal);
  const last = await civic.civicPage('elections', first.cursor, signal);
  assert.equal(last.items[0].id, '103');
  await civic.civicPage('politics', undefined, signal);
  assert.deepEqual(seen, ['elections:any:', 'elections:any:next', 'politics:false:']);
});

async function mount(t: TestContext) {
  const f = navigationFixture();
  const items = (await rows()).map(item => item.event);
  const routes: unknown[] = [];
  f.router.push = route => { routes.push(route); };
  const { useNavigationSession: useSession } = f.load('navigationSession.ts');
  const source = sdk();
  let reads = 0;
  let children = 0;
  let rejectRelated = true;
  let pending: (() => void) | undefined;
  const modules = {
    './polymarket.navigation': navigation,
    './catalog/civic': { ...civic, civicPage: async (tag: string) => ({ items: tag === 'midterms' ? [items[2]] : items }) },
    './catalog/electionDirectory': {
      ...elections,
      readElection: async (id: string, request: AbortSignal) => {
        reads++;
        if (id === '102') await new Promise<void>(resolve => { pending = resolve; });
        return elections.readElection(id, request, source);
      },
      electionChildren: async (item: civic.CivicEvent, request: AbortSignal) => {
        children++;
        if (rejectRelated) throw Error('offline');
        return elections.electionChildren(item, request, source);
      },
    },
    './catalog/politicsHub': { ...politics, movesFor: async () => ({ moves: [], failed: false }) },
    '@/lib/format': { formatUsdCompact: String },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval() {} },
    './PolymarketBrowseShell': { BrowseRows: ({ rows }: { rows: { id: string; content: React.ReactNode }[] }) =>
      rows.map(row => React.createElement(React.Fragment, { key: row.id }, row.content)) },
  };
  const common = { ...modules, './CivicFeed': f.load('CivicFeed.tsx', modules) };
  const Screen = f.load('PoliticsHub.tsx', {
    ...common, './ElectionDirectory': f.load('ElectionDirectory.tsx', common),
  }).PoliticsHub as React.ComponentType<Record<string, unknown>>;
  let session!: ReturnType<typeof useNavigationSession>;
  function Host() {
    session = useSession(null);
    return session.destination === 'Politics' ? React.createElement(Screen, {
      session, bottom: 8, calendarRef: { current: null }, remember() {},
    }) : null;
  }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Host)); });
  await act(async () => session.select('Politics'));
  t.after(async () => { await act(async () => tree.unmount()); });
  const button = (label: string) => tree.root.findAll(n => n.type === ('Pressable' as never) && n.props.accessibilityLabel === label)[0];
  const press = (label: string) => act(async () => { assert.ok(button(label), label); button(label).props.onPress(); });
  return { routes, button, press, session: () => session, allow: () => { rejectRelated = false; },
    finish: () => pending?.(), counts: () => [reads, children], text: () => JSON.stringify(tree.toJSON()) };
}

test('mounted Elections preserves country, office, order and anchor, retries only related questions and opens exact sides', async t => {
  const ui = await mount(t);
  await ui.press('Browse elections');
  await ui.press('France');
  await ui.press('President');
  await ui.press('By volume');
  const anchorId = '100';
  await act(async () => ui.session().update({ scrollY: 350, anchorId, anchorIndex: 2, anchorOffset: 18 }));
  await ui.press('Open election French presidential election');
  assert.match(ui.text(), /Closed, awaiting resolution/);
  assert.match(ui.text(), /Resolution confirmed/);
  assert.doesNotMatch(ui.text(), /won|Buy |Draft/);
  ui.allow();
  await ui.press('Retry related questions');
  assert.deepEqual(ui.counts(), [1, 2]);
  assert.match(ui.text(), /Turnout above 60/);
  await ui.press('Inspect Will B win?, Yes, 71%');
  const line = elections.electionRace((await rows())[0]).lines[0];
  assert.deepEqual(ui.routes, [navigation.getPolymarketInspectionHref(line.yes!.target!)]);
  await act(async () => { ui.session().back(); });
  const { state } = ui.session();
  assert.equal(state.anchorId, anchorId);
  assert.equal(state.anchorOffset, 18);
  assert.equal(state.scrollY, 350);
  assert.equal(state.filters[0], 'FR');
  assert.equal(state.electionOffice, 'President');
  assert.equal(state.electionSort, 'By volume');
  await ui.press('Calendar');
  await ui.press('Open election French presidential election');
  await ui.press('Back to calendar');
  assert.ok(ui.button('Markets'));
  assert.ok(ui.button('France').props.accessibilityState.selected);
});

test('overview and midterm links stay inside Politics, and a delayed country response cannot replace a new race', async t => {
  const ui = await mount(t);
  ui.allow();
  await ui.press('Open election India general election');
  assert.match(ui.text(), /Loading election/);
  await ui.press('Back to list');
  await ui.press('US midterms   All races');
  assert.ok(ui.button('United States').props.accessibilityState.selected);
  assert.ok(ui.button('Senate'));
  assert.equal(ui.button('Open election French presidential election'), undefined);
  await ui.press('Open election Senate control');
  await act(async () => ui.finish());
  assert.equal(ui.session().state.electionRace?.id, '103');
  assert.match(ui.text(), /Senate control/);
  assert.doesNotMatch(ui.text(), /India general election/);
  assert.equal(ui.routes.length, 0);
});
