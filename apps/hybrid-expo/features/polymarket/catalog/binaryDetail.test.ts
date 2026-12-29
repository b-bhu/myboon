import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { inspectMarket } from '../inspection';
import { navigationFixture } from '../navigationSession.fixture';
import { mountedOdds } from './oddsAdapter.fixture';
import { buildExecutableBuyQuote } from '../orderbookQuote';
import type { PolymarketInspectionTarget } from '../polymarket.navigation';
import { fetchBinaryDetail, sameBinaryTargets } from './details';
import { mapOrderbook } from './reads';
import { binarySelection } from './selection';
import { emptyMarketState, type MarketState } from './stream';

const conditionId = '0x' + 'a'.repeat(64);
const question = {
  id: '42', slug: 'launch', question: 'Will Starship launch by January 31?', conditionId,
  outcomes: ['No', 'Yes'], outcomePrices: ['0.6', '0.4'], positionIds: ['201', '202'],
  clobTokenIds: ['101', '102'], version: 'v2', active: true, closed: false, acceptingOrders: true,
  description: 'A successful liftoff is required.', resolutionSource: 'Launch operator',
  volume: '1503', category: 'Science', endDate: '2099-01-31T23:59:00Z',
};
const target: PolymarketInspectionTarget = {
  rootEventId: '10', eventId: '10', marketId: '42', side: 'yes', version: 'v2', conditionId, assetId: '201',
};
function sdk(changes: object = {}, changedLine: object = {}, eventChanges: object = {}) {
  const market = { ...question, ...changes };
  return createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/markets/slug/launch') return Response.json({ ...market, events: [{ id: 10 }] });
    assert.equal(url.pathname, '/events/10');
    return Response.json({
      id: '10', title: 'Launch', slug: 'launch-event', active: true, closed: false, ...eventChanges,
      markets: [{ ...market, ...changedLine }],
    });
  } });
}
const book = (assetId: string, ask: string) => mapOrderbook({
  conditionId, assetId, tickSize: '0.001', minOrderSize: '5', asks: [{ price: ask, size: '30' }],
  bids: [{ price: '0.25', size: '13' }],
});
function stream(): MarketState {
  return {
    ...emptyMarketState(), status: 'live', prices: { '201': 0.62, '202': 0.39 },
    books: { '201': book('201', '0.651'), '202': book('202', '0.43') },
  };
}

test('the displayed affirmative is separate from the SDK side for normal and No-first responses', async () => {
  const plain = await fetchBinaryDetail('launch', sdk());
  assert.ok(plain);
  assert.equal(plain.initial, 'no');
  assert.equal(plain.volume, 1503);
  assert.equal(plain.category, question.category);
  assert.deepEqual(plain.outcomes.map(o => [o.label, o.probability, o.target?.assetId]), [
    ['Yes', 0.4, '202'], ['No', 0.6, '201'],
  ]);
  const exact = await inspectMarket(target, undefined, sdk());
  assert.equal(exact?.binary?.initial, 'yes');
  assert.deepEqual(exact?.binary?.outcomes[1].target, target);
  const normal = await inspectMarket({ ...target, version: 'v1', side: 'no', assetId: '102' }, 'launch',
    sdk({ version: 'v1', outcomes: ['Yes', 'No'] }));
  assert.equal(normal?.binary?.outcomes[1].label, 'No');
  assert.equal(normal?.binary?.outcomes[1].target?.assetId, '102');
  assert.equal(normal?.binary?.initial, 'no');
});

test('missing, duplicate and replaced assets cannot substitute a different outcome', async () => {
  assert.equal(await inspectMarket(target, undefined, sdk({ positionIds: ['999', '202'] })), null);
  assert.equal(await inspectMarket(target, undefined, sdk({ positionIds: ['201', '201'] })), null);
  assert.equal(await inspectMarket(target, undefined, sdk({ positionIds: [] })), null);
  assert.equal(await fetchBinaryDetail('launch', sdk({}, { positionIds: ['202', '201'] })), null);
  const original = await fetchBinaryDetail('launch', sdk());
  const replaced = await fetchBinaryDetail('launch', sdk({ positionIds: ['301', '302'] }));
  assert.ok(original && replaced);
  assert.equal(sameBinaryTargets(original, replaced), false);
  const missing = await fetchBinaryDetail('launch', sdk({ positionIds: [], outcomePrices: [] }));
  assert.ok(missing);
  assert.equal(missing.terms, question.description);
  assert.equal(missing.source, question.resolutionSource);
  assert.ok(binarySelection(missing, stream(), 1).outcomes.every(o => !o.price && !o.target));
});

test('an opposite tick, missing ask, stale book or different condition never supplies a buy price', async () => {
  const detail = await fetchBinaryDetail('launch', sdk());
  assert.ok(detail);
  const live = stream();
  const selected = () => binarySelection(detail, live, 1).outcomes[1];
  assert.equal(selected().price, 0.651);
  assert.equal(selected().book?.tickSize, 0.001);
  assert.equal(selected().probability, 0.62);
  live.books['201'] = { ...book('201', '0.651'), asks: [] };
  assert.equal(selected().resting, true);
  live.status = 'degraded';
  assert.equal(selected().resting, false);
  live.status = 'live';
  live.books['201'] = book('201', '0.651');
  live.prices['202'] = 0.75;
  live.books['202'] = book('202', '0.81');
  assert.equal(selected().price, 0.651);
  live.status = 'degraded';
  assert.equal(selected().price, null);
  assert.equal(selected().probability, 0.6);
  live.status = 'live';
  for (const invalid of [
    { ...book('201', '0.651'), conditionId: 'wrong' }, book('202', '0.651'),
    book('201', '0.21'), { ...book('201', '0.651'), asks: [] },
  ]) {
    live.books['201'] = invalid;
    assert.equal(selected().price, null);
  }
  delete live.books['201'];
  assert.equal(selected().price, null);
  assert.equal(selected().probability, 0.6);
});

test('the earliest verified question, embedded line or parent deadline closes both actions', async () => {
  const ended = { endDate: '2020-01-01T00:00:00Z' };
  for (const source of [sdk({}, ended), sdk({}, {}, ended), sdk(ended, { endDate: question.endDate })]) {
    const detail = await fetchBinaryDetail('launch', source);
    assert.ok(detail);
    assert.equal(detail.deadline, Date.parse(ended.endDate));
    const result = binarySelection(detail, stream(), Date.parse('2021-01-01T00:00:00Z'));
    assert.equal(result.status, 'Closed, awaiting resolution');
    assert.ok(result.outcomes.every(o => o.price === null));
  }
  assert.equal((await fetchBinaryDetail('launch', sdk({ endDate: undefined })))?.deadline, null);
});

test('closed deep links, pending resolution and a late resolution preserve the question without inferring a winner', async () => {
  for (const [change, status] of [
    [{ acceptingOrders: false }, 'Suspended'],
    [{ closed: true, outcomePrices: ['1', '0'] }, 'Closed, awaiting resolution'],
    [{ closed: true, resolutionStatus: 'resolved' }, 'Resolved'],
  ] as const) {
    const result = await inspectMarket(target, undefined, sdk(change));
    assert.ok(result?.binary);
    const selection = binarySelection(result.binary, stream(), 1);
    assert.equal(selection.status, status);
    assert.equal(selection.outcomes[1].target?.assetId, target.assetId);
    assert.ok(selection.outcomes.every(o => !o.price));
  }
  const plain = await fetchBinaryDetail('launch', sdk());
  assert.ok(plain?.deadline);
  assert.equal(binarySelection(plain, stream(), plain.deadline).status, 'Closed, awaiting resolution');
  assert.equal(binarySelection(plain, { ...stream(), closed: ['202'] }, 1).status, 'Resolved');
});

test('a changed plain question or failed refresh cannot replace the original target, and profile remains reachable', async () => {
  const original = await fetchBinaryDetail('launch', sdk());
  const replacement = await fetchBinaryDetail('launch', sdk({ positionIds: ['301', '302'] }));
  const fixture = navigationFixture();
  let navigation = '';
  let calls = 0;
  fixture.router.push = href => { navigation = JSON.stringify(href); };
  const { PolymarketInspectionScreen } = fixture.load('PolymarketInspectionScreen.tsx', {
    '@/components/AppProfileButton': { AppProfileButton: 'Profile' },
    './BinaryQuestion': { BinaryQuestion: 'Binary' },
    './components/EventOutcomeLadder': { GroupedOutcomeLadder: 'Grouped' },
    './catalog/details': { sameBinaryTargets, fetchBinaryDetail: async () => {
      calls++;
      if (calls === 3) throw Error('offline');
      return calls === 2 ? replacement : original;
    } },
    './inspection': {},
    './navigationSession': { isPolymarketPreviewEnabled: () => true },
    './polymarket.navigation': { parseInspectionTarget: () => null },
  });
  let tree!: ReactTestRenderer;
  await act(() => { tree = create(React.createElement(PolymarketInspectionScreen, { params: {}, marketSlug: 'launch' })); });
  const binary = () => tree.root.findByProps({ detail: original }).props;
  try {
    assert.equal(binary().read, 'ready');
    for (const read of ['failed', 'failed', 'ready']) {
      await act(() => binary().retry());
      assert.equal(binary().read, read);
    }
    await act(() => tree.root.findByProps({ connected: false }).props.onPress());
    assert.equal(navigation, JSON.stringify({ pathname: '/', params: { openApp: 'polymarket' } }));
  } finally {
    await act(() => tree.unmount());
  }
});

test('mounted No link retains its chart and book across a different draft, retry and resolution', async () => {
  const detail = (await inspectMarket(target, undefined, sdk()))!.binary!;
  const fixture = navigationFixture();
  const live = stream();
  let historyId = '';
  let failed = false;
  let retries = 0;
  const { BinaryQuestion } = fixture.load('BinaryQuestion.tsx', {
    '@/lib/format': { formatUsdCompact: String },
    './catalog/selection': { binarySelection },
    './components/OddsHistory': mountedOdds(fixture, async (assetId, { through }) => {
      historyId = assetId;
      if (failed) throw Error('offline');
      return [{ timeMs: through, value: 0.4 }];
    }).component,
    './usePolymarketMarketStream': { usePolymarketMarketStream: (ids: string[], config: { conditionId: string }) => {
      assert.deepEqual([...ids], ['202', '201']);
      assert.equal(config.conditionId, conditionId);
      return live;
    } },
    './orderbookQuote': { buildExecutableBuyQuote },
    './components/OrderComposerSheet': { OrderComposerSheet: 'Draft' },
    './components/OrderbookView': { OrderbookView: 'Book' },
  });
  const screen = () => React.createElement(BinaryQuestion, { detail, read: 'ready', retry: () => { retries++; }, attempt: retries });
  let tree!: ReactTestRenderer;
  await act(() => { tree = create(screen()); });
  const press = (accessibilityLabel: string) => act(async () => tree.root.findByProps({ accessibilityLabel }).props.onPress());
  const visible = () => JSON.stringify(tree.toJSON());
  try {
    assert.equal(historyId, '201');
    assert.match(visible(), /Will Starship launch/);
    assert.match(visible(), /GMT/);
    assert.doesNotMatch(visible(), /Draft/);
    await press('Odds history 1W');
    await press('Compare sides');
    assert.equal(tree.root.findByType('Comparison' as never).props.series.length, 2);
    fixture.screenFocused = false;
    await act(async () => tree.update(screen()));
    fixture.screenFocused = true;
    await act(async () => tree.update(screen()));
    assert.equal(tree.root.findByProps({ accessibilityLabel: 'Odds history 1W' }).props.accessibilityState.selected, true);
    assert.equal(tree.root.findByProps({ accessibilityLabel: 'Compare sides' }).props.accessibilityState.selected, true);
    assert.equal(tree.root.findByProps({ accessibilityLabel: 'Inspect No' }).props.accessibilityState.selected, true);
    await press('Compare sides');
    await press('Order book');
    assert.equal(tree.root.findByProps({ loading: false }).props.book.assetId, '201');
    await press('Buy Yes 43¢');
    const draft = tree.root.findByProps({ pickLabel: 'Yes' }).props;
    assert.equal(draft.currentPrice, 0.43);
    assert.equal(draft.guardrail.blocking, true);
    assert.equal(draft.onConfirm({}), undefined);
    await act(() => draft.onClose());
    assert.equal(tree.root.findByProps({ loading: false }).props.book.assetId, '201');
    await press('Buy No 65.1¢');
    assert.equal(tree.root.findByProps({ pickLabel: 'No' }).props.currentPrice, 0.651);
    live.status = 'degraded';
    await act(() => tree.update(screen()));
    assert.doesNotMatch(visible(), /Draft/);
    assert.match(visible(), /stale/);
    await press('Refresh market');
    assert.equal(retries, 1);
    await press('How this settles');
    assert.match(visible(), /successful liftoff/);
    failed = true;
    await press('Chart');
    assert.match(visible(), /load history/);
    failed = false;
    live.closed = ['201'];
    await act(() => tree.update(screen()));
    assert.match(visible(), /Resolved/);
    assert.doesNotMatch(visible(), /Buy No|Buy Yes/);
    assert.equal(historyId, '201');
  } finally {
    await act(() => tree.unmount());
  }
});
