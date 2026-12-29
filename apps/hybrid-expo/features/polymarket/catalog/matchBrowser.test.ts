import assert from 'node:assert/strict';
import { inertDraft, setupDraft } from '../marketBuy.fixture';
import test from 'node:test';
import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from '../navigationSession.fixture';
import { mountedOdds } from './oddsAdapter.fixture';
import { historicalEnd, oddsWindow } from './oddsAdapter';
import { inspectMarket, inspectPreview } from '../inspection';
import { buildExecutableBuyQuote } from '../orderbookQuote';
import * as browser from './matchBrowser';
import * as status from './discoverHome';
import { binarySelection } from './selection';
import { emptyMarketState } from './stream';
import { mapOrderbook } from './reads';

function market(n: number, title: string, sportsMarketType: string, extra: object = {}) {
  return {
    id: String(n), question: title, groupItemTitle: title, sportsMarketType, version: 'v2',
    active: true, closed: false, acceptingOrders: true, endDate: '2025-01-01T00:00:00Z',
    outcomes: ['Yes', 'No'], outcomePrices: ['0.4', '0.6'], conditionId: '0x' + String(n).padStart(64, '0'),
    clobTokenIds: ['999', '998'], positionIds: [n + '1', n + '2'], ...extra,
  };
}
const root = {
  id: '10', title: 'Liverpool vs Everton', slug: 'epl-liv-eve', active: true, closed: false, live: true,
  markets: [market(11, 'Everton', 'moneyline'), market(12, 'Draw', 'moneyline'), market(13, 'Liverpool', 'moneyline')],
};
const total = market(21, 'Match total 2.5', 'soccer_totals', { outcomes: ['Over', 'Under'], line: 2.5 });
const totals = { ...root, slug: 'match-goals', id: '20', parentEventId: 10, markets: [
  total, market(22, 'Everton team total 2.5', 'soccer_team_totals', { outcomes: ['Over', 'Under'], line: 2.5 }),
  market(23, 'Liverpool team total 2.5', 'soccer_team_totals', { outcomes: ['Over', 'Under'], line: 2.5 }),
  market(24, 'Liverpool 2 - 1 Everton', 'soccer_exact_score'),
  market(25, 'Spread: Liverpool (-1.5)', 'spreads', { outcomes: ['Liverpool', 'Everton'], line: -1.5 }),
] };
const extras = { ...totals, id: '30', slug: 'corners', markets: [
  market(31, 'Corners over 5.5', 'total_corners', { closed: true }),
  market(32, 'Novel', 'novel_line', { acceptingOrders: false }),
  market(33, 'Resolved', 'total_corners', { closed: true, resolutionStatus: 'resolved' }),
  market(34, 'Corners over 6.5', 'total_corners'),
  market(37, 'Liverpool team total corners 2.5', 'soccer_team_total_corners', { outcomes: ['Over', 'Under'], line: 2.5 }),
  market(35, 'Missing identifier', 'spread', { positionIds: [] }),
] };

function sdk(parent = root, children = [totals, extras], failPage = false) {
  return createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/events/keyset') {
      assert.equal(url.searchParams.get('closed'), 'any');
      if (url.searchParams.has('after_cursor')) {
        if (failPage) throw Error('incomplete family');
        return Response.json({ events: children.slice(1) });
      }
      return Response.json({ events: children.slice(0, 1), next_cursor: 'second' });
    }
    const event = [parent, ...children].find(e => url.pathname === '/events/' + e.id || url.pathname === '/events/slug/' + e.slug);
    assert.ok(event, url.pathname);
    return Response.json(event);
  } });
}

test('the pinned Liverpool inventory contains 221 real lines, excludes synthetic rows and dedupes IDs', async () => {
  const code = readFileSync(new URL('../../../../../docs/design/polymarker/football.js', import.meta.url), 'utf8');
  const { markets } = runInNewContext(code + ';gameById("mersey")', { markets: [] });
  const lines = Array.from(markets as { displayOnly?: boolean; label: string; sportsMarketType: string }[])
    .filter(m => !m.displayOnly).map((m, i) => market(i + 100, m.label, m.sportsMarketType));
  const data = await browser.readFixture({ slug: root.slug }, undefined, sdk({ ...root, markets: [
    ...lines.slice(0, 3), market(51, 'Placeholder', '', { negRisk: true, active: false }),
  ] }, [{ ...totals, markets: lines.slice(2, 90) }, { ...extras, markets: lines.slice(90) }]));
  assert.equal(data?.lines.length, 221);
  assert.equal(new Set(data.lines.map(l => l.id)).size, 221);
  assert.ok(data.lines.some(l => l.category === 'Players'));
  assert.ok(data.lines.some(l => l.category === 'Halves'));
  assert.equal(data.selected?.group, 'Winner');
});

test('two- and three-way matches preserve named sides, child-only links and closed unfamiliar siblings', async () => {
  const data = (await browser.readFixture({ id: '10' }, undefined, sdk()))!;
  assert.equal(data.selected?.label, 'Liverpool');
  assert.deepEqual(data.lines.slice(0, 3).map(l => l.detail.outcomes[0].label), ['Liverpool Yes', 'Draw Yes', 'Everton Yes']);
  assert.equal(data.lines[0].detail.outcomes[1].target?.assetId, '132');
  assert.equal(data.lines[0].detail.active, true);
  const child = (await browser.readFixture({ slug: extras.slug }, undefined, sdk()))!;
  assert.equal(child.selected?.id, '34');
  assert.equal(child.lines.length, data.lines.length);
  assert.equal(child.lines.find(l => l.id === '32')?.group, 'Other');
  const lineStatus = (id: string) => binarySelection(child.lines.find(l => l.id === id)!.detail, emptyMarketState(), Date.now());
  assert.equal(lineStatus('31').status, 'Closed, awaiting resolution');
  assert.equal(lineStatus('32').status, 'Suspended');
  assert.equal(lineStatus('33').status, 'Resolved');
  assert.equal(lineStatus('35').verified, false);
  assert.equal((await browser.readFixture({ id: '10' }, undefined, sdk({ ...root, markets: [] })))?.selected?.id, '21');
  const pair = { ...root, title: 'Australia vs New Zealand', markets: [
    market(36, 'Match winner', 'moneyline', { outcomes: ['Australia', 'New Zealand'] }),
  ] };
  const two = await browser.readFixture({ id: '10' }, undefined, sdk(pair));
  assert.deepEqual(two?.selected?.detail.outcomes.map(o => o.label), ['Australia', 'New Zealand']);
  const three = { ...pair, markets: ['New Zealand', 'Australia', 'Draw'].map((name, n) => market(71 + n, name, 'moneyline')) };
  assert.deepEqual((await browser.readFixture({ id: '10' }, undefined, sdk(three, [])))?.lines.map(l => l.label),
    ['Australia', 'Draw', 'New Zealand']);
});

test('restricted live and FT without a finish timestamp retain in-play odds after the published kickoff', async () => {
  const startTime = '2026-12-10T12:00:00Z';
  const match = { ...root, startTime, endDate: startTime, markets: root.markets.map(m =>
    ({ ...m, endDate: startTime, gameStartTime: startTime })) };
  const access = async () => ({ venue: 'restricted', fresh: true });
  for (const [gameStatus, restricted, at] of [['In Progress', true, 13], ['FT', false, 14]] as const) {
    const parent = { ...match, restricted, gameStatus, live: restricted };
    const fixture = await browser.readFixture({ id: parent.id }, undefined, sdk(parent, []), access);
    const now = Date.UTC(2026, 11, 10, at);
    assert.equal(fixture?.lines.length, 3);
    for (const { detail } of fixture!.lines) {
      assert.equal(detail.active, false);
      assert.equal(detail.closed, !restricted);
      assert.equal(historicalEnd(detail), undefined);
      assert.equal(oddsWindow('1H', now, undefined, historicalEnd(detail)).through, now);
      if (restricted) assert.equal(historicalEnd({ ...detail, deadline: Date.parse(startTime) }), undefined);
    }
  }
  const finishedTimestamp = '2026-12-10T13:58:00Z';
  const finished = { ...match, live: false, gameStatus: 'FT', finishedTimestamp };
  const fixture = await browser.readFixture({ id: finished.id }, undefined, sdk(finished, []));
  assert.equal(historicalEnd(fixture!.selected!.detail), Date.parse(finishedTimestamp));
});

test('filtering, exact side identity and restriction checks apply across the whole family', async () => {
  const data = (await browser.readFixture({ id: '10' }, undefined, sdk()))!;
  const find = (q: string) => browser.filterFixture(data, q, 'All').map(l => l.id);
  assert.deepEqual(find('Liverpool No'), ['13']);
  assert.deepEqual(find('Match total under 2.5'), ['21']);
  assert.deepEqual(find('Liverpool team total under 2.5'), ['23']);
  assert.deepEqual(find('Liverpool team total corners under 2.5'), ['37']);
  assert.deepEqual(find('Everton +1.5'), ['25']);
  assert.deepEqual(find('2-1'), ['24']);
  const target = data.lines.find(l => l.id === '21')!.detail.outcomes[1].target!;
  assert.equal(target.assetId, '212');
  assert.equal((await inspectMarket(target, undefined, sdk()))?.fixture, true);
  assert.equal((await inspectPreview({ previewEventId: '10', fixtureSlug: root.slug }, sdk()))?.fixture, true);
  assert.equal((await browser.readFixture({ target }, undefined, sdk(root, [extras, totals])))?.selected?.detail.initial, 'no');
  for (const changes of [{ assetId: '998' }, { side: 'yes' as const }, { rootEventId: '99' }, { version: 'v1' as const }]) {
    assert.equal(await browser.readFixture({ target: { ...target, ...changes } }, undefined, sdk()), null);
  }
  const childLink = { previewEventId: totals.id, fixtureSlug: totals.slug };
  assert.equal((await inspectPreview(childLink, sdk()))?.fixture, true);
  assert.equal((await browser.readFixture({ id: totals.id, slug: totals.slug }, undefined, sdk()))?.selected?.group, 'Goals');
  const noWinner = { ...root, markets: [total] };
  assert.equal((await inspectPreview({ previewEventId: '10', fixtureSlug: root.slug }, sdk(noWinner, [])))?.fixture, true);
  for (const change of [{ gameStatus: 'FT' }, { finishedTimestamp: '2024-05-01T15:00:00Z' }]) {
    const final = await browser.readFixture({ target }, undefined, sdk({ ...root, ...change }));
    assert.equal(final?.selected?.detail.closed, true);
    assert.equal(final?.selected?.detail.active, false);
  }
  const unknown = { ...totals, markets: [market(21, 'Novel prop', '')] };
  const prop = await inspectMarket(target, undefined, sdk(root, [unknown]));
  assert.equal(prop?.fixture, true);
  assert.equal(prop?.binary, undefined);
  const restricted = { ...root, restricted: true };
  for (const proof of [{ venue: 'restricted', fresh: true }, { venue: 'open', fresh: false }, { venue: 'open', fresh: true }]) {
    const checked = await browser.readFixture({ target }, undefined, sdk(restricted), async () => proof);
    assert.equal(checked?.selected?.detail.active, proof.fresh && proof.venue === 'open');
  }
  assert.equal((await browser.readFixture({ target }, undefined, sdk(restricted)))?.selected?.detail.active, false);
  await assert.rejects(browser.readFixture({ target }, undefined, sdk(root, [totals, extras], true)));
  assert.equal((await browser.readFixture({ id: root.id }, undefined, sdk({ ...root, markets: [] }, [])))?.lines.length, 0);
});

test('Liverpool Under survives deliberate sign-in and credited return through the sport route, never a wallet switch or abandoned screen', async t => {
  const f = navigationFixture();
  const data = (await browser.readFixture({ slug: totals.slug }, undefined, sdk()))!;
  const detail = data.lines.find(l => l.id === '21')!.detail;
  const target = detail.outcomes[1].target!;
  const { state, api } = setupDraft(f, 'Sheet', detail.rules);
  let price = '0.44';
  let connected = true;
  const { MatchBrowser } = f.load('MatchBrowser.tsx', {
    './AccessDraftSheet': api, './accessReads': {}, './BinaryQuestion': { BinaryQuestion: 'Line' },
    './catalog/discoverHome': status, './catalog/selection': { binarySelection },
    '@/components/ui/ActionTray': { ActionTray: () => null },
    './catalog/matchBrowser': { ...browser, readFixture: async () => data },
    './usePolymarketMarketStream': { usePolymarketMarketStream: () => f.screenFocused && connected ? {
      ...emptyMarketState(), status: 'live', books: { [target.assetId]: mapOrderbook({
        conditionId: target.conditionId, assetId: target.assetId, minOrderSize: '1', tickSize: '0.01',
        asks: [{ price, size: '30' }], bids: [],
      }) },
    } : emptyMarketState() },
  });
  const shared = { './AccessDraftSheet': api, './navigationSession': { isPolymarketPreviewEnabled: () => true } };
  const { PolymarketInspectionScreen } = f.load('PolymarketInspectionScreen.tsx', {
    ...shared, './MatchBrowser': { MatchBrowser }, './BinaryQuestion': {}, './catalog/details': {},
    './inspection': {}, './polymarket.navigation': { parseInspectionTarget: () => null },
    './components/EventOutcomeLadder': {}, '@/components/AppProfileButton': { AppProfileButton: 'Profile' },
  });
  const { DetailSession } = f.load('DetailSession.tsx', {
    ...shared, '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({
      signer: f.wallet && { descriptor: { address: f.wallet } }, tradingAddress: state.wallet,
    }) },
  });
  const route = () => React.createElement(DetailSession, null,
    React.createElement(PolymarketInspectionScreen, { fixtureSlug: totals.slug, params: {} }));
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(route()); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const update = (focused = true) => act(async () => { f.screenFocused = focused; tree.update(route()); });
  const open = () => act(async () => tree.root.findByProps({ detail }).props.row.onPreview(target, Number(price)));
  const sheets = () => tree.root.findAllByType('Sheet' as never);
  const sheet = () => sheets()[0].props;
  const advance = () => act(async () => sheet().access.onPress());
  await open();
  await act(async () => {
    sheet().onAmountChange('3');
    sheet().access.edit({ mode: 'limit', limitPriceCents: 32, limitInput: '32' });
  });
  assert.equal(sheet().access.label, 'Sign in');
  await advance();
  const connection = tree.root.findByType('Connection' as never).props;
  await act(async () => {
    connection.onConnected();
    state.user = 'owner';
    f.wallet = '0x' + '1'.repeat(40);
    connection.onClose();
    tree.update(route());
  });
  assert.equal(sheet().access.label, 'Enable trading');
  await advance();
  await update();
  assert.equal(sheet().access.label, 'Add funds');
  assert.equal(state.setup, 1);
  await advance();
  await update(false);
  assert.equal(sheet().visible, false);
  const reads = state.reads;
  state.funds = 5;
  price = '0.47';
  connected = false;
  await update();
  assert.equal(sheet().selectedDepth.book, null);
  assert.equal(sheet().access.confirm, undefined);
  connected = true;
  await update();
  assert.ok(state.reads > reads);
  assert.equal(sheet().amount, '3');
  assert.equal(sheet().access.mode, 'limit');
  assert.equal(sheet().access.limitInput, '32');
  assert.equal(sheet().currentPrice, .47);
  assert.equal(sheet().selectedDepth.expectedPrice, .44);
  assert.equal(sheet().buy.target.assetId, '212');
  assert.equal(sheet().pickLabel, 'Under 2.5');
  assert.equal(typeof sheet().access.confirm, 'function');
  f.wallet = '0x' + '2'.repeat(40);
  await update();
  assert.equal(sheets().length, 0);
  await open();
  await update(false);
  await update();
  assert.equal(sheets().length, 0);
  connected = false;
  await open();
  assert.equal(sheets().length, 0);
  await update(false);
  connected = true;
  await update();
  assert.equal(sheets().length, 0, 'an abandoned price check cannot open a later ticket');
});

test('direct price preview preserves the inspected book, list and search, and never invokes setup or execution', async t => {
  const f = navigationFixture();
  let setup = 0;
  let stale = false;
  let replacement = false;
  let delayed = false;
  let finish!: () => void;
  const stream = (ids: string[], config: { conditionId: string }) => ({
    ...emptyMarketState(), status: stale ? 'degraded' : 'live',
    books: Object.fromEntries(ids.map(assetId => [assetId, mapOrderbook({ conditionId: config.conditionId,
      assetId, minOrderSize: '1', tickSize: '0.01', asks: [{ price: '0.44', size: '30' }], bids: [] })])),
  });
  const shared = {
    './catalog/selection': { binarySelection }, './usePolymarketMarketStream': { usePolymarketMarketStream: stream },
    './orderbookQuote': { buildExecutableBuyQuote }, './components/OrderComposerSheet': { OrderComposerSheet: 'Ticket' },
  };
  const binary = f.load('BinaryQuestion.tsx', {
    ...shared, './AccessDraftSheet': { useAccessDraft: () => () => { setup++; } },
    '@/lib/format': { formatUsdCompact: String }, './components/OrderbookView': { OrderbookView: 'Book' },
    './components/OddsHistory': mountedOdds(f).component,
  });
  const { MatchBrowser } = f.load('MatchBrowser.tsx', {
    './AccessDraftSheet': inertDraft(f, 'Ticket'),
    ...shared, './accessReads': {}, './BinaryQuestion': binary, './catalog/discoverHome': status,
    '@/components/ui/ActionTray': { ActionTray: (props: { visible: boolean }) =>
      props.visible ? React.createElement('Tray', props) : null },
    './catalog/matchBrowser': { ...browser, readFixture: async (input: browser.FixtureRequest) => {
      if (delayed) await new Promise<void>(resolve => { finish = resolve; });
      return browser.readFixture(input, undefined, sdk(root, [extras, replacement ? { ...totals, markets: [] } : totals]));
    } },
  });
  let tree!: ReactTestRenderer;
  const render = (key = 'wallet-a') => act(async () => {
    const element = React.createElement(MatchBrowser, { key, request: { slug: root.slug } });
    if (tree) tree.update(element);
    else tree = create(element);
  });
  await render();
  t.after(async () => { await act(async () => tree.unmount()); });
  const hosts = (type: string) => tree.root.findAll(n => typeof n.type === 'string' && n.type === type);
  const control = (label: string) => hosts('Pressable').find(n => n.props.accessibilityLabel === label)!;
  const press = (label: string) => act(async () => {
    assert.ok(control(label), label);
    assert.ok(!control(label).props.disabled);
    control(label).props.onPress();
  });
  await press('Compare sides');
  assert.deepEqual(Array.from(hosts('Comparison')[0].props.series, (line: { label: string }) => line.label),
    ['Liverpool', 'Draw', 'Everton']);
  assert.equal(hosts('Ticket').length, 0);
  await press('Order book');
  await press('Inspect Liverpool No');
  await press('All markets');
  const query = () => hosts('TextInput')[0].props;
  await act(async () => query().onChangeText('Match total under 2.5'));
  assert.equal(hosts('ScrollView')[0].findAllByType('Tray' as never).length, 0);
  await act(async () => hosts('ScrollView')[1].props.onScroll({ nativeEvent: { contentOffset: { y: 66 } } }));
  const tap = 'Buy Under 2.5 44¢ for Match total 2.5';
  await press(tap);
  assert.equal(hosts('Tray').length, 0);
  const sheet = hosts('Ticket')[0].props;
  assert.equal(sheet.side, 'no');
  assert.equal(sheet.pickLabel, 'Under 2.5');
  assert.equal(sheet.question, 'Match total 2.5');
  assert.equal(sheet.disabled, true);
  assert.equal(sheet.access.onPress, undefined);
  assert.ok(sheet.guardrail.blocking);
  sheet.onConfirm();
  await act(async () => sheet.onClose());
  assert.equal(query().value, 'Match total under 2.5');
  assert.equal(hosts('ScrollView')[1].props.contentOffset.y, 66);
  delayed = true;
  await press(tap);
  await act(async () => hosts('Tray')[0].props.onDismiss());
  await act(async () => { delayed = false; finish(); });
  assert.equal(hosts('Ticket').length, 0);
  await press('All markets');
  assert.equal(hosts('Book')[0].props.book.assetId, '132');
  replacement = true;
  await press(tap);
  assert.equal(hosts('Ticket').length, 0);
  replacement = false;
  await act(async () => hosts('Tray')[0].props.onDismiss());
  await press('Buy Draw Yes 44¢ for Draw');
  assert.equal(hosts('Ticket')[0].props.pickLabel, 'Draw Yes');
  stale = true;
  await render();
  assert.equal(hosts('Ticket').length, 0);
  stale = false;
  await render();
  await press('Buy Liverpool No 44¢ for Liverpool');
  await render('wallet-b');
  assert.equal(hosts('Ticket').length, 0);
  assert.equal(setup, 0);
});
