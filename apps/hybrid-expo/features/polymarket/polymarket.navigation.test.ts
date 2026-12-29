import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { inspectMarket, type InspectedMarket } from './inspection';
import { navigationFixture } from './navigationSession.fixture';
import { parsePositionLink, readLinkedPosition } from './position/positionLink';
import {
  getPolymarketInspectionHref, getPolymarketMarketHref, hasInspectionParams,
  parseInspectionTarget, type PolymarketInspectionTarget,
} from './polymarket.navigation';

function sportFor(slug: string): string | null {
  const href = getPolymarketMarketHref(slug);
  if (typeof href === 'string') return null;
  const params = href.params as Record<string, string> | undefined;
  return href.pathname.includes('/sport/') ? params?.sport ?? null : null;
}

test('routes every cricket competition to the shared cricket detail route', () => {
  // Tag discovery spans many league codes, all of which share one display sport.
  for (const slug of [
    'crint-sco2-are2-2026-08-03',
    'crichundred-tre-sun-2026-08-02',
    'crichundredw-mi-man-2026-08-02',
    'cricodc-ham-dur-2026-08-02',
    'cricodcl2w-sus-mid-2026-08-02',
    'cricmukono-mpa-bus-2026-07-29',
    'crickerala-pal-bla-2026-07-28',
    'criccpl-a-b-2026-08-02',
    'cricecseng-x-y-2026-08-02',
  ]) {
    assert.equal(sportFor(slug), 'cricket', `${slug} should route to cricket`);
  }
});

test('leaves non-cricket markets that merely start with cr on the generic route', () => {
  // crude-oil-all-time-high-by is a live, high-volume Polymarket event; a bare
  // 'cr' prefix test would send it to the cricket detail route and 404.
  for (const slug of [
    'crude-oil-all-time-high-by',
    'crypto-market-cap-2026',
    'croatia-parliamentary-election',
    'cr7-retires-in-2026',
  ]) {
    assert.equal(sportFor(slug), null, `${slug} must not route to a sport`);
  }
});

test('keeps legacy cricket-coded soccer competitions on their own routes', () => {
  assert.equal(sportFor('cricepl-ars-che-2026-08-15'), 'epl');
  assert.equal(sportFor('cricucl-rma-bar-2026-08-15'), 'ucl');
  assert.equal(sportFor('cricipl-mi-csk-2026-04-10'), 'ipl');
});

test('keeps direct sport prefixes and generic dated fixtures unchanged', () => {
  assert.equal(sportFor('epl-ars-che-2026-08-15'), 'epl');
  assert.equal(sportFor('fifwc-bra-arg-2026-06-20'), 'fifwc');
  assert.equal(sportFor('nba-lal-bos-2026-03-01'), 'nba');
});

const target: PolymarketInspectionTarget = {
  rootEventId: '10', eventId: '11', marketId: '42', conditionId: '0x' + 'a'.repeat(64),
  side: 'no', version: 'v2', assetId: '202',
};
const line = {
  id: '42', slug: 'goals-2pt5', version: 'v2', conditionId: target.conditionId,
  question: 'Total goals 2.5', outcomes: '["Over","Under"]',
  positionIds: ['201', '202'], clobTokenIds: ['101', '102'],
  active: true, closed: false, acceptingOrders: true,
};
const rootEvent = { id: '10', slug: 'match', active: true, closed: false, markets: [] };
const child = {
  ...rootEvent, id: '11', parentEventId: 10, title: 'Liverpool v Everton', slug: 'match-goals',
  markets: [{ ...line, id: '41', question: 'Other line' }, line],
};

function mockSdk(event: object, root: object = rootEvent) {
  return createPublicClient({
    fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname === '/events/10') return Response.json(root);
      assert.equal(url.pathname, '/events/11');
      return Response.json(event);
    },
  });
}

test('rich link carries only the verified identity and malformed selections cannot become slug links', () => {
  const fromQuote = { ...target, draft: '20', label: 'wrong' };
  assert.deepEqual(getPolymarketInspectionHref(fromQuote), {
    pathname: '/markets/polymarket/inspect', params: target,
  });
  assert.equal(hasInspectionParams({ slug: 'match', sport: 'epl' }), false);
  for (const partial of [{ side: '' }, { upId: '201' }, { downId: '202' }]) {
    assert.equal(hasInspectionParams(partial), true);
    assert.equal(parseInspectionTarget(partial), null);
  }
  assert.equal(hasInspectionParams({ slug: 'fixture', outcomeIndex: '0' }), true);
  assert.equal(parseInspectionTarget({ side: 'yes' }), null);
  for (const delta of [
    { assetId: '' }, { side: ['yes', 'no'] }, { side: 'Under' }, { version: undefined },
    { conditionId: '0xbad' }, { marketId: 'abc' }, { eventId: '11/12' },
    { positionId: '202' }, { tokenId: '102' }, { roundSlug: ['bad'] }, { outcomeIndex: '1' },
  ]) {
    const params = { ...target, ...delta };
    assert.equal(hasInspectionParams(params), true);
    assert.equal(parseInspectionTarget(params), null);
  }
});

test('the selected child, line and second SDK outcome survive reordering and closure', async () => {
  const result = {
    eventTitle: 'Liverpool v Everton', marketTitle: 'Total goals 2.5', outcome: 'Under', status: 'Open',
  };
  assert.deepEqual(await inspectMarket(target, 'match', mockSdk(child)), result);
  const reordered = { ...child, markets: [...child.markets].reverse() };
  assert.deepEqual(await inspectMarket(target, 'goals-2pt5', mockSdk(reordered)), result);
  assert.deepEqual(await inspectMarket(target, undefined, mockSdk(child, { ...rootEvent, closed: true })),
    { ...result, status: 'Closed' });
  const v1 = { ...child, markets: [{ ...line, version: 'v1' }] };
  assert.deepEqual(await inspectMarket({ ...target, version: 'v1', assetId: '102' }, undefined, mockSdk(v1)), result);
});

test('matching the parent alone, a stale protocol or a duplicate identity cannot select another market', async () => {
  for (const delta of [
    { marketId: '99' }, { rootEventId: '99' }, { version: 'v1' as const }, { assetId: '102' },
    { side: 'yes' as const }, { conditionId: '0x' + 'b'.repeat(64) }, { roundSlug: 'other' },
  ]) assert.equal(await inspectMarket({ ...target, ...delta }, undefined, mockSdk(child)), null);
  assert.equal(await inspectMarket(target, 'wrong-slug', mockSdk(child)), null);
  assert.equal(await inspectMarket(target, undefined, mockSdk({ ...child, markets: [line, line] })), null);
  assert.equal(await inspectMarket(target, undefined, mockSdk({
    ...child, markets: [{ ...line, positionIds: ['202', '202'] }],
  })), null);
});

test('a fixed window never advances to another round, even while awaiting settlement', async () => {
  const startTime = '2026-01-01T00:00:00Z';
  const endDate = '2026-01-01T00:05:00Z';
  const slug = 'btc-updown-5m-1767225600';
  const sdk = mockSdk({ ...child, slug, startTime, endDate, parentEventId: undefined, markets: [line] });
  const fixed = { ...target, rootEventId: '11', roundSlug: slug };
  assert.equal((await inspectMarket(fixed, undefined, sdk, new Date(startTime)))?.status, 'Open');
  assert.equal((await inspectMarket(fixed, undefined, sdk, new Date(endDate)))?.status, 'Ended');
  assert.equal(await inspectMarket({ ...fixed, roundSlug: 'next' }, undefined, sdk), null);
  assert.equal(await inspectMarket({ ...fixed, roundSlug: undefined }, undefined, sdk), null);
});

test('mounted inspection ignores a stale result and returns to the same Story by Android or header Back', async () => {
  const f = navigationFixture();
  f.wallet = 'original';
  const stack = ['Discover', 'Story 91', 'Inspection'];
  f.router.back = () => { stack.pop(); };
  f.router.replace = href => { stack[stack.length - 1] = String(href); };
  const pending: ((market: InspectedMarket | null) => void)[] = [];
  let preview = true;
  const { PolymarketInspectionScreen } = f.load('PolymarketInspectionScreen.tsx', {
    '@/components/AppProfileButton': { AppProfileButton: 'Profile' },
    './BinaryQuestion': { BinaryQuestion: 'Binary' },
    './components/EventOutcomeLadder': { GroupedOutcomeLadder: 'Grouped' },
    './catalog/details': {},
    './inspection': { inspectMarket: () => new Promise(resolve => pending.push(resolve)) },
    './navigationSession': { isPolymarketPreviewEnabled: () => preview, resetNavigationSession: () => {} },
    './polymarket.navigation': { parseInspectionTarget },
  });
  const screen = (params: Record<string, unknown>) => React.createElement(PolymarketInspectionScreen, { params });
  let tree!: ReactTestRenderer;
  await act(() => { tree = create(screen(target)); });
  const next = { ...target, assetId: '201', side: 'yes' };
  await act(() => tree.update(screen(next)));
  const market = { eventTitle: 'Fixture', marketTitle: 'Goals', status: 'Closed' as const, outcome: 'Over' };
  await act(async () => pending[1](market));
  await act(async () => pending[0]({ ...market, outcome: 'Under' }));
  const visible = () => JSON.stringify(tree.toJSON());
  assert.match(visible(), /Over/);
  assert.match(visible(), /View only/);
  assert.doesNotMatch(visible(), /Under|Buy|Sell|Confirm/);
  await act(() => { assert.ok(f.hardwareBack()); });
  assert.equal(stack.at(-1), 'Story 91');
  stack.push('Inspection');
  const headerBack = () => tree.root.findByProps({ accessibilityLabel: 'Back' }).props.onPress();
  await act(() => { headerBack(); });
  assert.equal(stack.at(-1), 'Story 91');

  await act(() => tree.update(screen(target)));
  await act(async () => pending[2](null));
  assert.match(visible(), /Market unavailable/);
  await act(() => tree.root.findByProps({ children: 'Try again' }).parent!.props.onPress());
  await act(async () => pending[3](market));
  assert.match(visible(), /View only/);
  f.wallet = null;
  await act(() => tree.update(screen(target)));
  assert.doesNotMatch(visible(), /Over/);
  await act(() => { headerBack(); });
  assert.equal(stack.at(-1), '/markets/polymarket');
  const calls = pending.length;
  await act(() => tree.update(screen({ side: 'yes' })));
  assert.match(visible(), /Market unavailable/);
  preview = false;
  await act(() => tree.update(screen(target)));
  assert.match(visible(), /Market unavailable/);
  assert.equal(pending.length, calls);
  await act(() => tree.unmount());
  assert.equal(f.hardwareBack(), false);

  preview = true;
  f.router.canGoBack = () => false;
  stack.splice(0, stack.length, 'Cold link');
  await act(() => { tree = create(screen(target)); });
  await act(() => { assert.ok(f.hardwareBack()); });
  assert.deepEqual(stack, ['/markets/polymarket']);
  await act(() => tree.unmount());
});

test('Wallet position links require a single exact account row, including across SDK pages', async () => {
  const base = { conditionId: target.conditionId, slug: 'fixture' };
  assert.equal(parsePositionLink(target), 'inspection');
  assert.equal(parsePositionLink({ ...base, side: 'no' }), 'inspection');
  for (const outcomeIndex of ['', '0x1', '1other', '01', '1.0', '-1', '2', ['0', '1']]) {
    assert.equal(parsePositionLink({ ...base, outcomeIndex }), null);
  }
  const explicit = parsePositionLink({ ...base, outcomeIndex: '1' });
  assert.ok(explicit && explicit !== 'inspection');
  const yes = { ...base, wallet: 'account', outcomeIndex: 0, outcome: 'Over', assetId: '100' };
  const no = { ...yes, outcomeIndex: 1, outcome: 'Under', assetId: '200' };
  const sdk = (...rows: object[]) => ({
    account: { wallet: 'account' },
    async *listPositions() {
      for (const row of rows) yield { items: [row] };
    },
  } as unknown as Parameters<typeof readLinkedPosition>[0]);
  assert.equal((await readLinkedPosition(sdk(yes, no), explicit, 'account'))?.asset, '200');
  assert.equal((await readLinkedPosition(sdk(no), base, 'account'))?.outcome, 'Under');
  assert.equal(await readLinkedPosition(sdk(yes), explicit, 'account'), null);
  assert.equal(await readLinkedPosition(sdk(yes, no), base, 'account'), null);
  assert.equal(await readLinkedPosition(sdk(no, no), explicit, 'account'), null);
  assert.equal(await readLinkedPosition(sdk(no), explicit, 'another'), null);
  assert.equal(await readLinkedPosition(sdk({ ...no, wallet: 'other' }), explicit, 'account'), null);
  assert.equal(await readLinkedPosition(sdk({ ...yes, outcomeIndex: undefined }),
    { ...base, outcomeIndex: 0 }, 'account'), null);
  assert.equal(await readLinkedPosition(sdk(no), { ...base, slug: 'other' }, 'account'), null);
});

test('changing account discards pending position loads and unavailable rows offer only Back and retry', async () => {
  const f = navigationFixture();
  const { useDetailBack } = f.load('useDetailBack.ts', {
    './navigationSession': { isPolymarketPreviewEnabled: () => true },
  });
  const pending: ((row: object | null) => void)[] = [];
  let back = 0;
  f.router.back = () => { back++; };
  let wallet = { tradingAddress: 'one', client: { account: { wallet: 'one' } } };
  const { PositionDetailScreen } = f.load('position/PositionDetailScreen.tsx', {
    '@/features/polymarket/useDetailBack': { useDetailBack },
    '@/features/polymarket/polymarket.api': { fetchActivity: async () => [] },
    '@/features/polymarket/polymarket.navigation': { getPolymarketMarketHref },
    '@/features/polymarket/formatPolymarketTitle': { formatPolymarketTitle: () => 'Match' },
    '@/features/polymarket/positionSellQuotes': {
      usePositionSellQuotes: () => ({ quotes: {}, booksByAsset: {} }),
      getPositionSellQuote: () => null,
    },
    '@/hooks/useOddsFormat': { useOddsFormat: () => ({ formatOdds: () => '--' }) },
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => wallet },
    '@/features/polymarket/usePolymarketUserStream': { usePolymarketUserStream() {} },
    './SellForm': { SellForm: 'SellForm' },
    '../navigationSession': { isPolymarketPreviewEnabled: () => false },
    './PositionOverview': { PositionOverview: 'PositionOverview' },
    './positionLink': { readLinkedPosition: () => new Promise(resolve => pending.push(resolve)) },
  });
  const show = () => React.createElement(PositionDetailScreen, { target });
  let tree!: ReactTestRenderer;
  await act(() => { tree = create(show()); });
  wallet = { tradingAddress: 'two', client: { account: { wallet: 'two' } } };
  await act(() => tree.update(show()));
  await act(async () => pending[1](null));
  await act(async () => pending[0]({ outcome: 'Previous', asset: '100', size: 5 }));
  assert.match(JSON.stringify(tree.toJSON()), /Position unavailable/);
  assert.doesNotMatch(JSON.stringify(tree.toJSON()), /SellForm|Previous/);
  await act(() => tree.root.findByProps({ accessibilityLabel: 'Retry loading position' }).props.onPress());
  await act(async () => pending[2]({ outcome: 'Under', asset: '200', size: 4 }));
  assert.ok(tree.root.findAllByProps({ children: 'UNDER' }).length);
  await act(() => { f.hardwareBack(); });
  assert.equal(back, 1);
  await act(() => tree.unmount());
});
