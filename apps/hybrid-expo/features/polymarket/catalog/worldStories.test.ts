import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as session from '../navigationSession';
import { navigationFixture } from '../navigationSession.fixture';
import { getPolymarketInspectionHref } from '../polymarket.navigation';
import * as civic from './civic';
import { politicalScope } from './politicsHub';
import { calendarGroup } from './universalSearch';
import * as world from './worldStories';

const now = Date.parse('2027-01-01T12:00:00Z');
const first = '2099-02-10T11:00:00Z';
const second = '2099-04-11T05:00:00Z';
const active = { active: true, closed: false };
function market(id: number, question: string, endDate?: string) {
  return {
    ...active, id: String(id), question, endDate, version: 'v2', acceptingOrders: true,
    conditionId: '0x' + String(id).padStart(64, '0'), outcomes: ['Yes', 'No'],
    positionIds: [id + '1', id + '2'], clobTokenIds: ['601', '602'], outcomePrices: ['0.33', '0.67'],
  };
}
const tags = (...values: string[]) => values.map((slug, i) => ({ slug, label: slug, id: String(i + 1) }));
const deal = {
  ...active, id: '11', title: 'Trade talks', tags: tags('politics', 'geopolitics', 'trade', 'usa', 'india', 'us-politics'),
  updatedAt: '2027-01-02T09:30:00Z', resolutionSource: 'javascript:bad', series: [{ id: '85', slug: 'bilateral-talks' }],
  markets: [
    { ...market(101, 'Agreement signed?', first), resolutionStatus: 'resolved', closed: true },
    market(102, 'Agreement in force?', second),
  ],
};
const oil = {
  ...active, id: '12', title: 'India oil prices', tags: tags('geopolitics', 'oil'),
  markets: [market(103, 'Oil above target?', first)],
};
const surprise = {
  ...active, id: '13', title: 'Trade talks', tags: tags('geopolitics'), countryName: 'Japan',
  markets: [market(104, 'No confirmed timeline?')],
};
const next = {
  ...active, id: '14', title: 'Next meeting', tags: tags('geopolitics'), countryName: 'US',
  series: [{ id: '85' }], markets: [market(105, 'Meet again?', second)],
};
const records = [deal, oil, surprise, next];
function sdk(only?: object) {
  return createPublicClient({ fetch: async input => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    if (/^\/events\/\d+$/.test(path)) return Response.json(only ?? records.find(row => row.id === path.split('/').at(-1)));
    return Response.json({ events: records });
  } });
}

async function sample() {
  const page = await sdk().listEvents({ closed: 'any' }).firstPage();
  return page.items;
}

test('both countries, Politics and Search point to one canonical event and exact versioned contracts', async () => {
  const events = await sample();
  const rows = civic.civicEvents(events, now);
  const list = world.worldStories([...rows, rows[0]]);
  assert.equal(list.length, 4);
  assert.deepEqual(list[0].countries.map(c => c.code), ['US', 'IN']);
  const india = world.scopedStories(list, { region: 'Asia', country: 'IN' });
  assert.deepEqual(india.map(r => r.event.id), ['11']);
  assert.equal(india[0], world.scopedStories(list, { country: 'US' })[0]);
  assert.equal(world.scopedStories(list, { country: 'US', region: 'Asia' }).length, 0);
  assert.equal(politicalScope(list[0], 'US politics'), true);
  const counts = world.worldCountries([...list, list[0]]);
  assert.deepEqual(counts.map(({ country, stories }) => [country.code, ...stories]),
    [['IN', '11'], ['JP', '13'], ['US', '11', '14']]);
  const choices = india[0].group.lines[0].choices;
  assert.equal(choices[1].target?.assetId, '1022');
  assert.equal(choices[1].target?.side, 'no');
  assert.equal(choices[1].target?.version, 'v2');
  assert.deepEqual(choices, calendarGroup(events[0], 'Politics', new Date(now))!.lines
    .find(line => line.id === '11:102')?.choices);
  assert.deepEqual(choices, calendarGroup(events[0], 'World', new Date(now))!.lines
    .find(line => line.id === '11:102')?.choices);
});

test('distinct settlement and cutoff clocks, scoped UTC milestones, and no inference from titles or reports', async () => {
  const entries = world.worldStories(civic.civicEvents(await sample(), now));
  const [trade, energy, unrelated] = entries;
  assert.equal(energy.countries.length, 0);
  assert.deepEqual(world.scopedStories(entries, { topic: 'Energy & shipping' }), [energy]);
  assert.equal(world.scopedStories(entries, { topic: 'Energy & shipping', country: 'IN' }).length, 0);
  assert.deepEqual(world.scopedStories(entries, { sort: 'Closing soon' })[0], energy);
  assert.deepEqual(trade.group.lines.map(l => [l.label, l.status, l.closeTime]), [
    ['Agreement in force?', 'Open', Date.parse(second)], ['Agreement signed?', 'Settled', Date.parse(first)],
  ]);
  assert.deepEqual(world.worldAgenda([trade, energy, unrelated], now).map(({ story, milestone }) =>
    [story.event.id, milestone.kind, milestone.time, story.group.lines[0].id]),
  [['12', 'close', Date.parse(first), '12:103'], ['11', 'close', Date.parse(second), '11:102']]);
  assert.deepEqual(world.worldAgenda([trade], Date.parse(second)), []);
  assert.equal(trade.group.title, unrelated.group.title);
  assert.deepEqual(world.relatedStories(trade, entries).map(r => [r.story.event.id, r.basis]), [['14', 'Same series']]);
  const shared = { ...unrelated, tags: new Set(['trade']), topics: trade.topics };
  assert.equal(world.relatedStories(trade, [shared])[0].basis, 'Shared topic');
  const signal = new AbortController().signal;
  await assert.rejects(world.readWorldStory('11', signal, sdk(oil)), /changed/);
  const actual = await world.readWorldStory('11', signal, sdk());
  assert.equal(actual?.group.lines[0].choices[1].target?.assetId, '1022');
});

async function mount(t: TestContext) {
  session.resetNavigationSession();
  const f = navigationFixture();
  const rows = await sample();
  const requests: (string | undefined)[] = [];
  let failedPage = true;
  let failedStory = true;
  const routes: unknown[] = [];
  f.router.push = href => { routes.push(href); };
  const model = { ...civic, civicPage: async (tag: string, cursor?: string) => {
    assert.equal(tag, 'geopolitics');
    requests.push(cursor);
    if (!cursor) return { items: rows.slice(0, 2), cursor: 'page2' };
    if (failedPage) { failedPage = false; throw Error('offline'); }
    return { items: rows.slice(1) };
  } };
  let hold: Promise<void> | undefined;
  const components = f.load('CivicFeed.tsx', {
    './polymarket.navigation': { getPolymarketInspectionHref }, './catalog/civic': model,
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval() {} },
  });
  const shell = f.load('PolymarketBrowseShell.tsx', {
    './navigationSession': session, '@/components/AppProfileButton': {}, '@/components/AppTopBar': {},
  });
  const { WorldHub } = f.load('WorldHub.tsx', {
    './WorldMap': { WorldMap: 'WorldMap' }, './catalog/worldMap': {},
    './catalog/civic': model, './CivicFeed': components, './PolymarketBrowseShell': shell,
    './catalog/worldStories': { ...world, readWorldStory: async (id: string, signal: AbortSignal) => {
      if (failedStory) { failedStory = false; throw Error('offline'); }
      if (hold) await hold;
      return world.readWorldStory(id, signal, sdk());
    } },
  });
  let nav!: ReturnType<typeof session.useNavigationSession>;
  function Host() {
    nav = session.useNavigationSession(f.wallet);
    const { remember } = shell.useBrowseBack(true, nav, () => false);
    return nav.destination === 'World' ? React.createElement(WorldHub, { session: nav, remember, bottom: 11 }) : null;
  }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Host)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  await act(async () => nav.select('World'));
  const button = (label: string) => tree.root.findAll(n =>
    n.type === ('Pressable' as never) && n.props.accessibilityLabel === label)[0];
  return {
    requests, routes, button, state: () => nav.state,
    text: () => tree.root.findAllByType('Text' as never).flatMap(n => n.children).join(' '),
    press: (label: string) => act(async () => { assert.ok(button(label), label); button(label).props.onPress(); }),
    scroll: (y: number) => act(async () => nav.update({ anchorId: '11', anchorIndex: 2, anchorOffset: 8, scrollY: y })),
    back: () => act(async () => { assert.ok(f.hardwareBack()); }),
    defer: (promise: Promise<void>) => { hold = promise; },
  };
}

test('country and sort survive paging failures, scoped Calendar and exact No return, no unsupported Latest', async t => {
  const ui = await mount(t);
  assert.doesNotMatch(ui.text(), /Latest|javascript|Reported/);
  await ui.press('Closing soon');
  await ui.press('Regions');
  await ui.press('Asia');
  assert.equal(ui.button('United States'), undefined);
  await ui.press('India');
  await ui.press('More World stories');
  assert.match(ui.text(), /Market data is stale/);
  assert.ok(ui.button('Inspect Agreement in force?, No, Unavailable'));
  await ui.press('Couldn’t load World. Retry');
  assert.deepEqual(ui.requests, [undefined, 'page2', 'page2']);
  assert.equal(ui.state().world?.country, 'IN');
  assert.equal(ui.state().world?.sort, 'Closing soon');
  await ui.press('Topics');
  await ui.press('Energy & shipping');
  assert.match(ui.text(), /No stories match/);
  await ui.press('Trade & sanctions');
  await ui.press('Calendar');
  assert.match(ui.text(), /Trading closes/);
  assert.doesNotMatch(ui.text(), /Agreement signed|Oil above target/);
  await ui.scroll(349);
  await ui.press('Open story Trade talks');
  assert.match(ui.text(), /Showing last available questions/);
  await ui.press('Couldn’t load World. Retry');
  assert.match(ui.text(), /Settled/);
  await ui.press('Inspect Agreement in force?, No, 67%');
  const story = (await world.readWorldStory('11', new AbortController().signal, sdk()))!;
  assert.deepEqual(ui.routes, [getPolymarketInspectionHref(story.group.lines[0].choices[1].target!)]);
  assert.equal(ui.state().world?.trail?.at(-1)?.id, '11');
  await ui.press('Open story Next meeting');
  await ui.back();
  assert.ok(ui.button('Back to Calendar'));
  await ui.back();
  assert.equal(ui.state().scrollY, 349);
  assert.equal(ui.state().anchorOffset, 8);
  assert.equal(ui.state().world?.tab, 'Calendar');
  assert.equal(ui.state().world?.topic, 'Trade & sanctions');
  assert.equal(ui.state().world?.region, 'Asia');
  assert.equal(ui.state().world?.country, 'IN');
  await ui.back();
  assert.ok(ui.button('Overview').props.accessibilityState.selected);
});

test('late story retries cannot overwrite another scope, and broadening recovers unlocated events', async t => {
  const ui = await mount(t);
  await ui.press('Open story Trade talks');
  let release!: () => void;
  ui.defer(new Promise<void>(resolve => { release = resolve; }));
  await ui.press('Couldn’t load World. Retry');
  await ui.back();
  await ui.press('Topics');
  await ui.press('Energy & shipping');
  await act(async () => release());
  assert.ok(ui.button('Open story India oil prices'));
  assert.doesNotMatch(ui.text(), /Agreement in force|Agreement signed|Couldn’t load World/);
  await ui.press('Clear filters');
  assert.ok(ui.button('Open story Trade talks'));
});
