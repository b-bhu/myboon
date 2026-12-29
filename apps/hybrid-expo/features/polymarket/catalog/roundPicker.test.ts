import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { inspectMarket, inspectRound } from '../inspection';
import { navigationFixture } from '../navigationSession.fixture';
import { client } from './client';
import * as config from './config';
import { fetchFastSeries, fetchRoundPage, verifiedWindow, type RoundPage } from './crypto';
import * as rounds from './rounds';
import { fastPairs, roundClock, roundState, type FastSeries, type RoundWindow } from './rounds';

const start = Date.parse('2026-12-27T12:00:00Z');
const step = 300_000;
const directory = [
  { id: 10684, ...fastPairs.find(row => row.asset === 'BTC' && row.interval === '5m')! },
  { id: 10683, ...fastPairs.find(row => row.asset === 'ETH' && row.interval === '5m')! },
  { id: 10333, ...fastPairs.find(row => row.asset === 'SOL' && row.interval === '4h')! },
];
const active = { active: true, closed: false };
const series = directory.map(({ id, slug, recurrence }) => ({ id: String(id), slug, recurrence, ...active }));
function event(n: number, changes: object = {}) {
  const time = start + n * step;
  return {
    id: String(100 + n), slug: 'btc-updown-5m-' + (100 + n), series: [series[0]], ...active,
    startTime: new Date(time).toISOString(), endDate: new Date(time + step).toISOString(),
    markets: [{
      id: String(200 + n), conditionId: '0x' + String(100 + n).padStart(64, '0'), version: 'v2',
      outcomes: ['Down', 'Up'], outcomePrices: ['0', '1'], ...active, acceptingOrders: true,
      positionIds: [String(300 + n), String(400 + n)], clobTokenIds: ['99', '98'],
      ...changes,
    }],
  };
}

function setup(t: TestContext) {
  const urls: URL[] = [];
  const past = event(-2, { resolutionStatus: 'resolved', closed: true });
  const sdk = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    urls.push(url);
    if (url.pathname === '/series') return Response.json([
      ...series,
      { ...series[2], slug: 'xrp-up-or-down-4h', active: false },
      { ...series[1], slug: 'btc-up-or-down-15m' },
      { ...series[1], slug: 'unrecognized-up-or-down-5m' },
    ]);
    if (url.pathname === '/events/keyset') {
      if (url.searchParams.has('end_date_max')) return Response.json({ events: [event(-1), past] });
      if (url.searchParams.has('after_cursor')) return Response.json({ events: [event(2), event(3)] });
      return Response.json({ events: [
        event(-1), event(0), event(2), { ...event(4), series: [series[1]] },
        { ...event(5), endDate: event(6).endDate }, event(6, { positionIds: ['1', '1'] }),
      ], next_cursor: 'next' });
    }
    assert.ok(url.pathname === '/events/98' || url.pathname === '/events/slug/' + past.slug);
    return Response.json(past);
  } });
  t.mock.method(client, 'listSeries', sdk.listSeries);
  t.mock.method(client, 'listEvents', sdk.listEvents);
  return { sdk, urls };
}

test('only active SDK pairs with matching asset and recurrence are offered', async t => {
  const { urls } = setup(t);
  assert.deepEqual(await fetchFastSeries(), directory);
  assert.equal(urls[0].searchParams.getAll('slug').length, 20);
  assert.ok(urls[0].searchParams.getAll('slug').includes('solana-up-or-down-hourly'));
  assert.equal(urls[0].searchParams.get('exclude_events'), 'true');
});

test('actual adjacent windows retain the original cursor time, UTC gap and rollover without guessed slugs', async t => {
  const { urls } = setup(t);
  const series = directory[0];
  const signal = new AbortController().signal;
  const page = await fetchRoundPage(series, false, signal, undefined, start);
  assert.deepEqual(page.rows.map(row => row.id), ['100', '102']);
  const [current, next] = page.rows;
  assert.equal(current.link.upId, '400');
  assert.equal(current.link.downId, '300');
  assert.equal(roundState(current, start - 1), 'Upcoming');
  assert.equal(roundState(current, start), 'Live');
  assert.equal(roundClock(current, start + step - 1), '00:01 left');
  assert.equal(roundState(current, start + step), 'Awaiting result');
  assert.equal(roundClock(next, start + step), 'Starts in 05:00');
  assert.ok(!page.rows.some(row => roundState(row, start + step) === 'Live'));
  assert.equal(roundState({ ...next, active: false }, next.start), 'Unavailable');
  const more = await fetchRoundPage(series, false, signal, page, next.start);
  assert.deepEqual(more.rows.map(row => row.id), ['100', '102', '103']);
  assert.equal(urls[1].searchParams.get('series_id'), String(series.id));
  assert.equal(urls[1].searchParams.get('after_cursor'), 'next');
  assert.equal(urls[1].searchParams.get('end_date_min'), new Date(start).toISOString());
});

test('a scheduled round counts down before orders open and cannot become live without fresh eligibility', async () => {
  const sdk = createPublicClient({ fetch: async () => Response.json({ events: [
    event(1, { acceptingOrders: false }), event(1, { acceptingOrders: true }), event(2, { closed: true }),
  ] }) });
  const events = (await sdk.listEvents().firstPage()).items;
  const [waiting, live, closed] = events.map(row => verifiedWindow(row, directory[0])!);
  assert.equal(roundState(waiting, start), 'Upcoming');
  assert.equal(roundClock(waiting, start), 'Starts in 05:00');
  assert.equal(roundState(waiting, start + step), 'Unavailable');
  assert.equal(roundState(waiting, start + step + 1), 'Unavailable');
  assert.equal(roundState(live, start + step), 'Live');
  assert.equal(roundState(closed, start), 'Unavailable');
});

test('a terminal price alone is not a result and a dated link and position retain the original Down asset', async t => {
  const { sdk, urls } = setup(t);
  const page = await fetchRoundPage(directory[0], true, new AbortController().signal, undefined, start);
  assert.equal(urls[0].searchParams.get('closed'), 'any');
  assert.equal(urls[0].searchParams.get('end_date_max'), new Date(start).toISOString());
  const [unresolved, resolved] = page.rows;
  assert.equal(roundState(unresolved, start), 'Awaiting result');
  assert.equal(roundState(resolved, start), 'Up won');
  const later = new Date(start + 10 * step);
  assert.equal((await inspectRound(resolved.link, sdk, later))?.round?.start, start - 2 * step);
  const result = await inspectMarket({
    rootEventId: resolved.id, eventId: resolved.id, marketId: '198', conditionId: resolved.link.conditionId,
    side: 'yes', assetId: resolved.link.downId, version: 'v2', roundSlug: resolved.link.roundSlug,
  }, undefined, sdk, later);
  assert.equal(result?.outcome, 'Down');
  assert.equal(result?.round?.start, start - 2 * step);
  assert.equal(result?.status, 'Closed');
});

type Pending = {
  series: FastSeries; past: boolean; signal: AbortSignal; previous?: RoundPage;
  resolve: (page: RoundPage) => void; reject: (error: Error) => void;
};
function windowAt(id: string, offset = 0): RoundWindow {
  return {
    id, start: start + offset, end: start + offset + step, scheduled: true, active: true,
    link: { roundSlug: id, conditionId: '0x' + '1'.repeat(64), upId: '401', downId: '301' },
  };
}

async function mount(t: TestContext, params: object) {
  const f = navigationFixture();
  const routes: unknown[] = [];
  const reads: Pending[] = [];
  let clock = start;
  let tick!: () => void;
  f.router.push = route => { routes.push(route); };
  const { FastRoundsScreen } = f.load('FastRoundsScreen.tsx', {
    './catalog/config': config,
    './catalog/rounds': rounds,
    './catalog/crypto': {
      fetchFastSeries: async () => directory,
      fetchRoundPage: (series: FastSeries, past: boolean, signal: AbortSignal, previous?: RoundPage) =>
        new Promise<RoundPage>((resolve, reject) => reads.push({ series, past, signal, previous, resolve, reject })),
    },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: (cb: () => void) => { tick = cb; } },
    '@/components/ui/ActionTray': {
      ActionTray: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => visible ? children : null,
    },
    './useDetailBack': { useDetailBack: () => f.router.back },
  }, { Date: class extends Date { static now() { return clock; } } });
  let tree!: ReactTestRenderer;
  const render = () => act(async () => {
    const node = React.createElement(FastRoundsScreen, { params });
    if (tree) tree.update(node);
    else tree = create(node);
  });
  await render();
  t.after(async () => { await act(async () => tree.unmount()); });
  const press = (label: string) => act(async () => {
    const button = tree.root.findAll(node => typeof node.type === 'string' && node.props.accessibilityLabel?.startsWith(label))[0];
    assert.ok(button, label);
    button.props.onPress();
  });
  const visible = () => JSON.stringify(tree.toJSON());
  const result = (index: number, ...rows: RoundWindow[]) => act(async () => reads[index].resolve({ rows, anchor: clock }));
  const advance = (amount: number) => act(async () => { clock += amount; tick(); });
  return { f, press, render, reads, routes, visible, result, advance };
}

test('an unavailable shortcut keeps its asset and offers only verified alternatives', async t => {
  const ui = await mount(t, { seriesSlug: 'xrp-up-or-down-daily' });
  assert.match(ui.visible(), /No intervals available/);
  assert.equal(ui.reads.length, 0);
  await ui.press('Switch asset');
  await ui.press('Bitcoin');
  assert.match(ui.visible(), /Choose an interval/);
  await ui.press('5m');
  assert.equal(ui.reads.length, 1);
  assert.equal(ui.reads[0].series.slug, directory[0].slug);
  assert.equal(ui.routes.length, 0);
});

test('a preserved interval never accepts the previous pair’s late read and unsupported intervals need a choice', async t => {
  const ui = await mount(t, { seriesSlug: directory[0].slug });
  assert.equal(ui.reads[0].series.asset, 'BTC');
  await ui.press('Switch asset');
  await ui.press('Ethereum');
  assert.ok(ui.reads[0].signal.aborted);
  assert.equal(ui.reads[1].series.interval, '5m');
  assert.equal(ui.reads[1].series.asset, 'ETH');
  await ui.result(1, windowAt('eth', step));
  await ui.result(0, windowAt('btc'));
  assert.match(ui.visible(), /No live round right now/);
  assert.match(ui.visible(), /Starts in 05:00/);
  await ui.press('Switch asset');
  await ui.press('Solana');
  assert.equal(ui.reads.length, 2);
  assert.match(ui.visible(), /Choose an interval/);
  await ui.press('4h');
  assert.equal(ui.reads[2].series.asset, 'SOL');
  assert.equal(ui.reads[2].series.interval, '4h');
  assert.equal(ui.routes.length, 0);
});

test('the minute refresh keeps expanded upcoming rows and walks the fresh cursor', async t => {
  const ui = await mount(t, { seriesSlug: directory[0].slug });
  const first = windowAt('first');
  const later = windowAt('later', step * 3);
  await act(async () => ui.reads[0].resolve({ rows: [first], anchor: start, cursor: 'one' as RoundPage['cursor'] }));
  await ui.press('Rounds');
  await ui.press('Show later rounds');
  await ui.result(1, first, later);
  assert.match(ui.visible(), /12:15 – 12:20 UTC/);
  await ui.advance(61_000);
  assert.equal(ui.reads[2].previous, undefined);
  await act(async () => ui.reads[2].resolve({
    rows: [first], anchor: start + 61_000, cursor: 'new' as RoundPage['cursor'],
  }));
  assert.equal(ui.reads[3].previous?.cursor, 'new');
  assert.match(ui.visible(), /12:15 – 12:20 UTC/);
  await ui.result(3, first, later);
  assert.match(ui.visible(), /12:15 – 12:20 UTC/);
});

test('series re-entry resolves the current window, stale indicators disappear and a past result opens only its fixed link', async t => {
  const ui = await mount(t, { seriesSlug: directory[0].slug });
  await ui.result(0, windowAt('earlier'));
  assert.match(ui.visible(), /Live   05:00 left/);
  await ui.advance(61_000);
  await act(async () => ui.reads[1].reject(Error('offline')));
  assert.doesNotMatch(ui.visible(), /Live   /);
  assert.match(ui.visible(), /out of date/);
  await ui.press('Couldn’t load rounds');
  await ui.result(2, windowAt('earlier'));
  await ui.press('Rounds');
  await ui.press('Past');
  assert.equal(ui.reads[3].past, true);
  await act(async () => ui.reads[3].reject(Error('offline')));
  await ui.press('Couldn’t load rounds');
  assert.ok(ui.reads[4].past);
  const old = windowAt('dated', -step);
  await ui.result(4, old);
  await ui.press('2026-12-27  11:55');
  assert.deepEqual(JSON.parse(JSON.stringify(ui.routes)), [{ pathname: '/markets/polymarket/updown', params: old.link }]);
  ui.f.screenFocused = false;
  await ui.render();
  ui.f.screenFocused = true;
  await ui.render();
  assert.equal(ui.reads[5].series.slug, directory[0].slug);
  await ui.advance(step);
  await ui.result(5, windowAt('new', step));
  assert.match(ui.visible(), /12:05 – 12:10 UTC/);
  assert.doesNotMatch(ui.visible(), /11:55/);
  assert.equal(ui.routes.length, 1);
});
