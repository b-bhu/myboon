import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from '../navigationSession.fixture';
import * as session from '../navigationSession';
import { getPolymarketInspectionHref } from '../polymarket.navigation';
import * as civic from './civic';
import { worldGeography } from './worldGeography';
import * as map from './worldMap';
import * as world from './worldStories';

function market(id: number) {
  return {
    id: String(id), question: 'Will agreement ' + id + ' take effect?', version: 'v2',
    active: true, closed: false, acceptingOrders: true, outcomes: ['Yes', 'No'],
    conditionId: '0x' + String(id).padStart(64, '0'), positionIds: [id + '1', id + '2'],
    clobTokenIds: ['411', '421'], outcomePrices: ['0.28', '0.72'],
  };
}
function event(id: number, title: string, tags: string[], markets = [market(id * 10)]) {
  return { id: String(id), title, active: true, closed: false, markets,
    tags: [...tags, 'geopolitics'].map((slug, i) => ({ id: String(i + 1), slug, label: slug })) };
}
const events = [
  event(11, 'Bilateral talks', ['usa', 'us-politics', 'india', 'trade'], [market(101), market(102)]),
  event(12, 'Energy plan', ['india', 'energy']),
  event(13, 'Port agreement', ['singapore', 'shipping']),
  event(14, 'No confirmed location', ['sanctions']),
  event(15, 'Budget', ['france', 'economy']),
];
async function sample() {
  const sdk = createPublicClient({ fetch: async () => Response.json({ events }) });
  const { items } = await sdk.listEvents({ closed: 'any' }).firstPage();
  return { items, stories: world.worldStories(civic.civicEvents(items, Date.now())) };
}

test('offline Natural Earth points use actual polygon interiors and unsupported coordinates stay unavailable', () => {
  for (const [code, path] of Object.entries(worldGeography)) {
    const location = map.interior(path);
    assert.ok(location && Math.abs(location.lat) <= 90 && Math.abs(location.lng) <= 180, code);
  }
  const india = map.location('IN')!;
  const usa = map.location('US')!;
  assert.ok(india.lng > 68 && india.lng < 95 && india.lat > 10 && india.lat < 35);
  assert.ok(usa.lng > -124 && usa.lng < -70 && usa.lat > 25 && usa.lat < 50);
  assert.ok(map.location('TW')!.lng > 120);
  assert.equal(map.location('SG'), undefined);
  for (const invalid of [undefined, '', 'M0 0l1z', 'M0 0l-1 0 1 20z', 'M99 2l4 0 4 0z']) {
    assert.equal(map.interior(invalid), undefined);
  }
  // A square with a central lake has no land at its bounding-box centre.
  const inside = map.interior('M0 0l100 0 0 100-100 0zM40 20l20 0 0 60-20 0z')!;
  const x = (inside.lng + 180) * 20;
  assert.ok(x < 40 || x > 60);
});

test('pinch retains its focal point, drags wrap longitude and repeated gestures stay in bounds', () => {
  const home = map.home();
  const india = map.location('IN')!;
  const focus = map.project(home, india);
  const point = { x: .45, y: .48 };
  const zoomed = map.move(home, 2, focus, point);
  const after = map.project(zoomed, india);
  assert.ok(Math.abs(after.x - point.x) < 1e-9 && Math.abs(after.y - point.y) < 1e-9);
  const moved = map.move(home, 1, { x: .1, y: .2 }, { x: .9, y: .7 });
  assert.equal(moved.lng, 72);
  assert.equal(moved.lat, 0);
  let camera = home;
  for (let i = 0; i < 120; i++) {
    camera = map.move(camera, i % 3 ? 15 : .001, { x: 0, y: 1 }, { x: 120 + i, y: -50 });
    assert.ok(camera.zoom >= 1 && camera.zoom <= 10);
    assert.ok(camera.lng >= -180 && camera.lng < 180);
    assert.ok(Math.abs(camera.lat) <= 90 - 90 / camera.zoom);
  }
  assert.equal(map.move(camera, NaN), camera);
  assert.equal(map.move(camera, 1, { x: NaN, y: 0 }), camera);
  const europe = map.home('Europe');
  assert.equal(map.inView(europe, 'IN'), false);
  assert.equal(map.panTo(europe, 'IN').country, undefined);
  assert.equal(map.inView(map.reveal(europe, 'IN'), 'IN'), true);
});

test('cross-border counts are per event, and viewport, topic, list and missing geography stay distinct', async () => {
  const { stories } = await sample();
  const global = map.atlas(stories, {});
  assert.deepEqual(global.stories.map(s => s.event.id), ['11', '12', '15']);
  const pins = map.markers(global.countries, global.camera, { x: 288, y: 236 }, 'IN');
  assert.equal(pins[0].country.code, 'IN');
  assert.equal(pins[0].count, 2);
  assert.equal(pins.find(p => p.country.code === 'US')?.count, 1);
  for (const pin of pins) {
    assert.ok(pin.label && pin.label.x >= 22 && pin.label.y >= 22 && pin.label.x <= 266 && pin.label.y <= 214);
  }
  assert.deepEqual(map.atlas(stories, { map: map.home('Europe') }).stories.map(s => s.event.id), ['15']);
  const narrow = map.atlas(stories, { region: 'Asia', topic: 'Trade & sanctions' });
  assert.deepEqual(narrow.visible.map(c => c.country.code), ['IN']);
  assert.deepEqual(narrow.stories.map(s => s.event.id), ['11']);
  const missing = map.atlas(stories, { query: 'sG' });
  assert.deepEqual(missing.visible.map(c => c.country.code), ['SG']);
  assert.equal(missing.stories[0].event.id, '13');
  assert.equal(map.atlas(stories, { country: 'SG' }).stories[0].event.id, '13');
  assert.deepEqual(map.atlas(stories, { mapFailed: true }).stories.map(s => s.event.id), ['11', '12', '13', '15']);
  assert.equal(world.scopedStories(stories, {}).length, 5);
});

type Touch = Record<string, number>;
function gesture() {
  const actions = {
    start: (_event: Touch) => {}, update: (_event: Touch) => {}, end: () => {},
    onStart(fn: (e: Touch) => void) { actions.start = fn; return actions; },
    onUpdate(fn: (e: Touch) => void) { actions.update = fn; return actions; },
    onFinalize(fn: () => void) { actions.end = fn; return actions; },
    runOnJS() { return actions; }, minDistance() { return actions; }, maxPointers() { return actions; },
  };
  return actions;
}

async function mount(t: TestContext) {
  const data = await sample();
  const f = navigationFixture();
  session.resetNavigationSession();
  const source = { ...civic, civicPage: async () => ({ items: data.items, cursor: 'next' }) };
  const ui = f.load('CivicFeed.tsx', {
    './catalog/civic': source, './polymarket.navigation': { getPolymarketInspectionHref },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval() {} },
  });
  const pan = gesture(), pinch = gesture();
  let fail = false;
  const canvas = f.load('WorldMap.tsx', {
    './catalog/worldMap': map, './catalog/worldGeography': { worldGeography }, './catalog/civic': source,
    './CivicFeed': ui,
    'react-native-gesture-handler': { GestureDetector: 'GestureDetector',
      Gesture: { Pan: () => pan, Pinch: () => pinch, Simultaneous: () => ({}) } },
    'react-native-svg': { __esModule: true, G: 'G', Line: 'Line', Circle: 'Circle', Path: 'Path',
      default: ({ children }: { children: React.ReactNode }) => {
        if (fail) throw Error('Native geometry failed');
        return children;
      } },
  });
  const shell = f.load('PolymarketBrowseShell.tsx', {
    './navigationSession': session, '@/components/AppProfileButton': {}, '@/components/AppTopBar': {},
  });
  const { WorldHub } = f.load('WorldHub.tsx', {
    './catalog/civic': source, './CivicFeed': ui, './PolymarketBrowseShell': shell, './WorldMap': canvas,
    './catalog/worldMap': map, './catalog/worldStories': { ...world, readWorldStory: async (id: string) =>
      data.stories.find(s => s.event.id === id) },
  });
  let nav!: ReturnType<typeof session.useNavigationSession>;
  function Host() {
    nav = session.useNavigationSession(f.wallet);
    const { remember } = shell.useBrowseBack(true, nav, () => false);
    return nav.destination === 'World' ? React.createElement(WorldHub, { session: nav, remember, bottom: 0 }) : null;
  }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Host)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  await act(async () => nav.select('World'));
  const button = (label: string) => tree.root.findAll(n => n.type === ('Pressable' as never) && n.props.accessibilityLabel === label)[0];
  return {
    button, pan, pinch, state: () => nav.state, fail: (value: boolean) => { fail = value; },
    text: () => tree.root.findAllByType('Text' as never).map(n => n.children.join('')).join(' '),
    press: (label: string) => act(async () => { assert.ok(button(label), label); button(label).props.onPress(); }),
    scroll: () => act(async () => nav.update({ anchorId: '11', anchorIndex: 2, anchorOffset: 7, scrollY: 407 })),
    type: (value: string) => act(async () => tree.root.findByType('TextInput' as never).props.onChangeText(value)),
    back: () => act(async () => { assert.ok(f.hardwareBack()); }),
  };
}

test('native pin and country search reach one story, Back restores its camera and list, reset stays regional', async t => {
  const ui = await mount(t);
  await ui.press('Map');
  assert.match(ui.text(), /Counts include loaded stories only/);
  assert.equal(ui.button('Map pin India').props.accessibilityValue.text, '2 loaded stories');
  await ui.press('Asia');
  await ui.press('Zoom in');
  await ui.press('Map pin India');
  assert.equal(ui.state().world?.country, 'IN');
  const camera = ui.state().world?.map;
  await ui.scroll();
  await ui.press('Open story Bilateral talks');
  assert.ok(ui.button('Inspect Will agreement 102 take effect?, No, 72%'));
  await ui.back();
  assert.deepEqual(ui.state().world?.map, camera);
  assert.equal(ui.state().scrollY, 407);
  assert.equal(ui.state().anchorOffset, 7);
  assert.ok(ui.button('Map pin India').props.accessibilityState.selected);
  await ui.press('Clear country');
  assert.match(ui.text(), /Stories in view/);
  await ui.press('Find country');
  await ui.type('INDI');
  assert.equal(ui.button('India').props.accessibilityValue.text, '2 loaded stories');
  await ui.press('India');
  assert.ok(ui.button('Open story Bilateral talks'));
  await ui.press('Reset map');
  assert.deepEqual(ui.state().world?.map, map.home('Asia'));
  assert.equal(ui.state().world?.country, 'IN');
  await ui.press('Find country');
  await ui.type('singapore');
  await ui.press('Regions');
  await ui.press('India');
  await ui.press('Map');
  assert.ok(ui.button('Map pin India').props.accessibilityState.selected);
  await ui.press('Africa');
  assert.match(ui.text(), /No stories match/);
  await ui.press('All regions');
  await act(async () => {
    ui.pinch.start({ focalX: 144, focalY: 118 });
    ui.pinch.update({ numberOfPointers: 2, scale: 2, focalX: 144, focalY: 118 });
    ui.pinch.end();
  });
  assert.equal(ui.state().world?.map?.zoom, 2);
  await act(async () => {
    ui.pan.start({});
    ui.pan.update({ numberOfPointers: 1, translationX: 72, translationY: 0 });
    ui.pan.end();
  });
  assert.equal(ui.state().world?.map?.lng, -45);
  await ui.press('Zoom out');
  assert.ok(ui.state().world!.map!.zoom < 2);
});

test('render failures retain a working list, including countries missing from the geometry', async t => {
  const ui = await mount(t);
  ui.fail(true);
  await ui.press('Map');
  assert.match(ui.text(), /Map unavailable/);
  await ui.type('singapore');
  await ui.press('Singapore');
  assert.match(ui.text(), /No map location for Singapore/);
  assert.ok(ui.button('Open story Port agreement'));
  await ui.press('Open story Port agreement');
  await ui.back();
  ui.fail(false);
  await ui.press('Retry map');
  await ui.press('Reset map');
  assert.ok(ui.button('Open story Port agreement'));
  assert.equal(ui.state().world?.country, 'SG');
  assert.ok(ui.button('Clear country'));
  await ui.back();
  assert.equal(ui.state().world?.country, undefined);
  await ui.back();
  assert.ok(ui.button('Open story No confirmed location'));
});
