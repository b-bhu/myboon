import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from '../navigationSession.fixture';
import * as navigation from '../polymarket.navigation';
import * as calendar from './calendar';
import { agenda, calendarPage, calendarSources, historical, milestoneFor,
  type CalendarCriteria, type CalendarPage, type CalendarSource } from './calendar';
import { client } from './client';
import * as finder from './marketFinder';
import { defaults, periodBounds, type Finder, type Milestone } from './marketFinder';
import { finderFixture } from './marketFinder.fixture';
import { cleanCriteria, criteriaKey, loadSearches, persistSearches } from './savedSearches';
import * as search from './universalSearch';
import { calendarGroup, type SearchCursor, type SearchGroup } from './universalSearch';

const now = Date.parse('2027-01-09T00:00:00Z'); // Saturday
const day = 86_400_000;
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const cid = (id: number) => '0x' + String(id).padStart(64, '0');
const criteria = (window: Finder['window'] = 'all', milestone: Milestone = 'all',
  filters: Partial<Finder> = {}): CalendarCriteria =>
  ({ scope: 'Everywhere', text: '', finder: { ...defaults(), sort: 'soon', window, ...filters }, milestone });
const range = criteria('dates', 'close', { from: '2027-01-09', to: '2027-01-10' });

function market(id: number, minutes?: number, extra: object = {}) {
  return {
    id: String(id), conditionId: cid(id), slug: 'question-' + id, question: 'Question ' + id,
    active: true, closed: false, acceptingOrders: true, version: 'v2',
    outcomes: ['Yes', 'No'], outcomePrices: ['0.3', '0.7'],
    positionIds: [String(id * 10), String(id * 10 + 1)], clobTokenIds: ['999', '998'],
    endDate: minutes === undefined ? undefined : at(minutes), ...extra,
  };
}
function event(id: number, markets: object[], extra: object = {}) {
  return {
    id: String(id), title: 'Event ' + id, slug: 'event-' + id, category: 'Politics',
    active: true, closed: false, markets, ...extra,
  };
}
async function normalized(...events: object[]) {
  const sdk = createPublicClient({ fetch: async () => Response.json({ events }) });
  return (await sdk.listEvents().firstPage()).items.map(item => calendarGroup(item, 'Everywhere', new Date(now))!);
}
const story = event(5, [market(1, 30), market(2, 30), market(3, 80)], { startTime: at(15), endDate: at(6000) });

test('UTC midnight, weekend and date endpoints do not depend on local sports days', t => {
  const before = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  t.after(() => { if (before) process.env.TZ = before; else delete process.env.TZ; });
  assert.deepEqual(periodBounds(criteria('today').finder, now - 1), [now - day, now]);
  assert.deepEqual(periodBounds(criteria('today').finder, now), [now, now + day]);
  for (const stamp of [now - 1, now, now + 2 * day - 1]) {
    assert.deepEqual(periodBounds(criteria('weekend').finder, stamp), [now, now + 2 * day]);
  }
  assert.deepEqual(periodBounds(criteria('weekend').finder, now + 2 * day), [now + 7 * day, now + 9 * day]);
  assert.deepEqual(periodBounds(range.finder, now + 6 * day), [now, now + 2 * day]);
});

test('a partial or zoneless trading deadline cannot erase a verified future UTC event', async t => {
  const before = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  t.after(() => { if (before) process.env.TZ = before; else delete process.env.TZ; });
  const noon = new Date('2027-01-09T12:00:00Z');
  const startTime = '2027-01-09T14:00:00Z';
  const events = ['2027-01-09', '2027-01-09T01:00:00', '2027-01-09T12:00:00Z', '2027-01-09T13:00:00+01:00']
    .flatMap((endDate, i) => [
      event(20 + i, [market(20 + i, undefined, { endDate })], { startTime }),
      event(30 + i, [market(30 + i)], { startTime, endDate }),
    ]);
  const sdk = createPublicClient({ fetch: async () => Response.json({ events }) });
  const page = await sdk.listEvents().firstPage();
  const groups = page.items.map(item => calendarGroup(item, 'Everywhere', noon)!);
  for (const group of groups.slice(0, 4)) {
    const line = group.lines[0];
    assert.equal(line.status, 'Open');
    assert.ok(Number.isNaN(line.closeTime));
    assert.equal(historical(line, noon.getTime()), false);
  }
  for (const group of groups.slice(4)) {
    assert.equal(group.lines[0].status, 'Closed');
    assert.equal(group.lines[0].closeTime, noon.getTime());
  }
  const blocks = agenda(groups, criteria('today'), noon.getTime());
  assert.equal(blocks.length, 4);
  assert.ok(blocks.every(block => block.clock === 'event' && block.at === Date.parse(startTime)));
});

test('live games ignore kickoff as a cutoff while pauses, closures and results stay distinct', async () => {
  const gameStartTime = at(-10);
  const line = { gameStartTime, sportsMarketType: 'moneyline' };
  const game = { live: true, startTime: gameStartTime, endDate: gameStartTime };
  const [playing, ended, closed] = await normalized(
    event(51, [
      market(51, -10, line), market(52, 90, line), market(53, -1, line),
      market(54, -10, { ...line, closed: true }),
      market(55, -10, { ...line, umaResolutionStatus: 'resolved' }),
      market(56, -10, { ...line, acceptingOrders: false }),
    ], game),
    event(52, [market(57, -10, line)], { ...game, ended: true }),
    event(53, [market(58, -10, line)], { ...game, closed: true }));
  assert.deepEqual(playing.lines.map(line => line.status), ['Live', 'Live', 'Closed', 'Closed', 'Settled', 'Suspended']);
  assert.ok(Number.isNaN(playing.lines[0].closeTime));
  assert.ok(Number.isNaN(playing.lines[5].closeTime));
  assert.equal(historical(playing.lines[0], now), false);
  assert.equal(playing.lines[1].closeTime, Date.parse(at(90)));
  assert.equal(agenda([playing], criteria('today'), now)[0].at, Date.parse(at(90)));
  assert.equal(ended.lines[0].status, 'Closed');
  assert.equal(closed.lines[0].status, 'Closed');
});

test('start, close, unknown and independent expected result stay separate, never inferred from creation or finish', async () => {
  const [scheduled, missing, partial, expired] = await normalized(story,
    event(6, [market(4)], { creationDate: at(50), startDate: at(50), finishedTimestamp: at(100) }),
    event(7, [market(5, 25)], { startTime: '2027-01-09' }),
    event(8, [market(6, -5, { closed: true, umaEndDate: at(125) })]));
  assert.deepEqual(milestoneFor(scheduled.lines[0], criteria(), now), { clock: 'event', at: Date.parse(at(15)) });
  assert.deepEqual(milestoneFor(scheduled.lines[0], criteria(), now + 20 * 60_000), { clock: 'close', at: Date.parse(at(30)) });
  assert.deepEqual(milestoneFor(partial.lines[0], criteria(), now), { clock: 'close', at: Date.parse(at(25)) });
  assert.deepEqual(milestoneFor(missing.lines[0], criteria(), now), { clock: null, at: null });
  assert.equal(milestoneFor(missing.lines[0], criteria('today'), now), null);
  assert.equal(milestoneFor(expired.lines[0], criteria(), now), null);
  assert.deepEqual(milestoneFor(expired.lines[0], criteria('all', 'result'), now), { clock: null, at: null });
  assert.equal(milestoneFor(expired.lines[0], criteria('today', 'result'), now), null);
  assert.deepEqual(milestoneFor(expired.lines[0], criteria(), now, Date.parse(at(350))),
    { clock: 'result', at: Date.parse(at(350)) });
  const history = criteria('dates', 'close', { from: '2027-01-08', to: '2027-01-08' });
  assert.ok(historical(expired.lines[0], now));
  assert.deepEqual(agenda([expired], history, now)[0].at, Date.parse(at(-5)));
});

test('only tagged releases with verified future times appear, and grouped deadlines retain independent source events', async () => {
  const tags = [{ slug: 'earnings', id: '35' }];
  const groups = await normalized(story, event(9, [market(9, 30)], { tags, startTime: at(8) }),
    event(10, [market(10, 48)], { tags }), event(11, [market(11, 55)], { tags, startTime: at(-10) }));
  assert.deepEqual(agenda(groups, criteria('releases'), now).map(block => block.title), ['Event 9']);
  const merged = agenda([...groups, ...groups], range, now);
  assert.deepEqual(merged.map(b => [b.title, b.lines.length]),
    [['Event 5', 2], ['Event 9', 1], ['Event 10', 1], ['Event 11', 1], ['Event 5', 1]]);
  assert.equal(merged[0].lines[1].choices[1].target?.assetId, '21');
  const [changed] = await normalized(event(5, [market(1, 60), market(2, 70), market(3, -1, { closed: true })]));
  const latest = agenda([groups[0], changed], criteria('today', 'close'), now);
  assert.deepEqual(latest.map(b => b.at), [Date.parse(at(60)), Date.parse(at(70))]);
});

test('SDK market pagination follows a child deadline, hydrates exact sources and checks calendar scope', async t => {
  const urls: URL[] = [];
  const groupedStory = { ...story, markets: [market(1, 30, { groupItemTitle: '20 to 30' }), ...story.markets.slice(1)] };
  const api = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    urls.push(url);
    if (url.pathname === '/markets/keyset') {
      const second = url.searchParams.has('after_cursor');
      return Response.json({ markets: [{ ...market(second ? 3 : 2, second ? 80 : 30), events: [{ id: '5' }] }],
        next_cursor: second ? undefined : 'more' });
    }
    assert.equal(url.pathname, '/events/keyset');
    return Response.json({ events: [groupedStory, event(44, [market(77, 30)], { category: 'Sports' })] });
  } });
  for (const method of ['listMarkets', 'listEvents'] as const) t.mock.method(client, method, api[method]);
  const read = (cursor?: SearchCursor) => calendarPage('close', range, now, cursor, new AbortController().signal);
  const first = await read();
  assert.equal(first.groups[0].lines[0].format, 'range', 'the grouping evidence is outside the current deadline page');
  assert.ok(first.cursor);
  const second = await read(first.cursor);
  assert.equal(urls[0].searchParams.get('end_date_min'), at(0));
  assert.equal(urls[0].searchParams.get('closed'), 'false');
  assert.equal(urls[0].searchParams.get('end_date_max'), new Date(now + 2 * day - 1).toISOString());
  assert.equal(urls[1].searchParams.get('id'), '5');
  assert.equal(urls[2].searchParams.get('after_cursor'), 'more');
  assert.deepEqual(agenda([...first.groups, ...second.groups], range, now)
    .map(b => b.lines[0].choices[1].target?.assetId), ['21', '31']);
  assert.deepEqual(calendarSources(range), ['close', 'archive']);
  await calendarPage('archive', range, now, undefined, new AbortController().signal);
  assert.equal(urls.at(-2)?.searchParams.get('closed'), 'true');
  const q = { ...criteria('today', 'event'), scope: 'Politics' as const };
  const events = await calendarPage('event', q, now, undefined, new AbortController().signal);
  assert.deepEqual(events.groups.map(g => g.id), ['5']);
  assert.equal(urls.at(-1)?.searchParams.get('tag_slug'), 'politics');
});

test('saved calendars preserve the milestone, category and UTC semantics across time and wallet changes', async () => {
  const data = new Map<string, string>();
  const store = { getItem: async (id: string) => data.get(id) ?? null,
    setItem: async (id: string, text: string) => { data.set(id, text); } };
  const rolling = { ...criteria('today', 'event'), scope: 'Politics' as const };
  const { milestone: ignored, ...ordinary } = rolling;
  assert.equal(ignored, 'event');
  assert.notEqual(criteriaKey(rolling), criteriaKey(ordinary));
  assert.notEqual(criteriaKey(criteria()), criteriaKey({ ...ordinary, scope: 'Everywhere' }));
  await persistSearches(store, 'a', [{ name: 'Upcoming', criteria: rolling }, { name: 'History', criteria: range }]);
  const [relative, fixed] = await loadSearches(store, 'A');
  assert.deepEqual(relative.criteria, rolling);
  assert.deepEqual(periodBounds(relative.criteria.finder, now + day), [now + day, now + 2 * day]);
  assert.deepEqual(fixed.criteria, range);
  assert.deepEqual(await loadSearches(store, 'b'), []);
  assert.equal(cleanCriteria(criteria('releases', 'result')).milestone, 'all');
  assert.throws(() => cleanCriteria({ ...rolling, milestone: 'invented' as Milestone }));
  assert.deepEqual(calendarSources({ ...rolling, text: 'government' }), ['search']);
});

type Pending = {
  source: CalendarSource; criteria: CalendarCriteria; cursor?: SearchCursor; signal: AbortSignal;
  anchor: number;
  resolve: (page: CalendarPage) => void; reject: (error: Error) => void;
};

async function mount(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = navigationFixture();
  const routes: unknown[] = [];
  f.router.push = href => { routes.push(href); };
  let clock = now;
  const foreground = new Map<number, () => void>();
  const reads: Pending[] = [];
  const result = f.load('CalendarResults.tsx', {
    './catalog/marketFinder': finder,
    './catalog/calendar': { ...calendar, calendarPage: (source: CalendarSource, criteria: CalendarCriteria,
      anchor: number, cursor: SearchCursor, signal: AbortSignal) =>
      new Promise<CalendarPage>((resolve, reject) => reads.push({ source, criteria, anchor, cursor, signal, resolve, reject })) },
    '@/hooks/useFocusedAppStateInterval': {
      useFocusedAppStateInterval(cb: () => void, delay: number, options: { enabled?: boolean }) {
        if (options.enabled === false) foreground.delete(delay);
        else foreground.set(delay, cb);
      },
    },
  }, { Date: class extends Date { static now() { return clock; } } });
  const { UniversalSearch } = f.load('UniversalSearch.tsx', {
    ...finderFixture(f), './CalendarResults': result, './catalog/search': { ...search, searchPage: async () => ({ groups: [] }) },
    './polymarket.navigation': navigation,
    '@/components/ui/ActionTray': { ActionTray: ({ children }: { children: React.ReactNode }) => children },
  }) as typeof import('../UniversalSearch');
  let tree!: ReactTestRenderer;
  const render = (visible = true, asCalendar = true) => act(async () => {
    const node = React.createElement(UniversalSearch, {
      walletKey: null, destination: 'Politics', calendar: asCalendar, visible,
      onClose() {}, onInspect() {}, restoreFocusRef: { current: null },
    });
    if (tree) tree.update(node); else tree = create(node);
  });
  const tick = () => act(async () => t.mock.timers.tick(300));
  const press = (label: string | RegExp) => act(async () => {
    const button = tree.root.findAll(node => String(node.type) === 'Pressable' &&
      (typeof label === 'string' ? node.props.accessibilityLabel === label : label.test(node.props.accessibilityLabel ?? ''))).at(-1);
    assert.ok(button && !button.props.disabled, String(label));
    button.props.onPress({ currentTarget: { label: String(label) } });
  });
  await render();
  await tick();
  t.after(async () => { await act(async () => tree.unmount()); });
  return { routes, reads, press, tick, render, visible: () => JSON.stringify(tree.toJSON()),
    resume: (time: number) => act(async () => { clock = time; foreground.forEach(tick => tick()); }),
    focus: async (value: boolean) => { f.screenFocused = value; await render(); },
    respond: (i: number, groups: SearchGroup[], cursor?: string) =>
      act(async () => reads[i].resolve({ groups, cursor: cursor as SearchCursor })) };
}

test('mounted calendar retries only the failed source and restores expanded exact selections after Back', async t => {
  const [group] = await normalized(story);
  const ui = await mount(t);
  assert.deepEqual(ui.reads.map(r => r.source), ['event', 'close', 'catalog']);
  assert.equal(ui.reads[0].criteria.scope, 'Politics');
  await ui.respond(0, [group]);
  await act(async () => ui.reads[1].reject(Error('offline')));
  await ui.respond(2, []);
  assert.match(ui.visible(), /Schedule may be out of date/);
  await ui.press('Retry trading closes');
  assert.equal(ui.reads[3].source, 'close');
  await ui.respond(3, [group], 'page2');
  await ui.press(/^View markets for Event 5/);
  await ui.press('Inspect Question 2, No');
  assert.deepEqual(ui.routes[0], navigation.getPolymarketInspectionHref(group.lines[1].choices[1].target!));
  await ui.focus(false);
  await ui.focus(true);
  assert.match(ui.visible(), /Inspect Question 2, No/);
  await ui.press('Show more markets');
  assert.equal(ui.reads[4].cursor, 'page2');
  await ui.respond(4, [group]);
  assert.equal(ui.visible().match(/Inspect Question 2, No/g)?.length, 1);
  assert.doesNotMatch(ui.visible(), /Buy |Confirm order/);
});

for (const [window, days] of [['Next 48 hours', 2], ['Next 7 days', 7]] as const) {
  test('same-day foreground reloads the tail of ' + window + ' and replays page depth and expansion', async t => {
    const [first, later] = await normalized(
      event(61, [market(61, 1200), market(62, 1200)]),
      event(63, [market(63, (days * 24 + 15) * 60)]));
    const ui = await mount(t);
    await ui.resume(now + 10 * 3_600_000);
    await ui.press('Filters');
    await ui.press('Trading closes');
    await ui.press(window);
    await ui.press('Show markets');
    await ui.tick();
    assert.equal(ui.reads[3].anchor, now + 10 * 3_600_000);
    await ui.respond(3, [first], 'prior');
    await ui.press('Show more markets');
    await ui.respond(4, []);
    await ui.press(/^View markets for Event 61/);
    assert.match(ui.visible(), /Inspect Question 61, No/);
    assert.doesNotMatch(ui.visible(), /Event 63/);
    await ui.resume(now + 18 * 3_600_000);
    await ui.tick();
    assert.equal(ui.reads[5].anchor, now + 18 * 3_600_000);
    assert.equal(ui.reads[5].cursor, undefined);
    await ui.respond(5, [first], 'updated');
    assert.equal(ui.reads[6].cursor, 'updated');
    await ui.respond(6, [later]);
    assert.match(ui.visible(), /Inspect Question 61, No/);
    assert.match(ui.visible(), /Event 63/);
  });
}

test('mounted filters ignore old reads, recompute UTC Today on foreground, and restore a saved calendar from Search', async t => {
  const [group] = await normalized(story);
  const ui = await mount(t);
  await ui.press('Today');
  await ui.tick();
  assert.ok(ui.reads[0].signal.aborted);
  await ui.respond(0, [group]);
  await ui.respond(3, []);
  await ui.respond(4, []);
  assert.match(ui.visible(), /No matching times/);
  await ui.press('Filters');
  await ui.press('Trading closes');
  await ui.press('Show markets');
  await ui.tick();
  assert.equal(ui.reads[5].criteria.milestone, 'close');
  await ui.respond(5, [group]);
  assert.match(ui.visible(), /00:30 UTC/);
  await ui.resume(now + day);
  await ui.tick();
  assert.equal(ui.reads[6].source, 'close');
  await ui.respond(6, []);
  assert.doesNotMatch(ui.visible(), /00:30 UTC/);
  await ui.press('Save search');
  await ui.press('Save search');
  await ui.render(false);
  await ui.render(true, false);
  await ui.press('Saved searches');
  await ui.press(/^Open saved search/);
  await ui.tick();
  const last = ui.reads.at(-1)!;
  assert.equal(last.criteria.scope, 'Politics');
  assert.equal(last.criteria.milestone, 'close');
  assert.equal(last.criteria.finder.window, 'today');
});
