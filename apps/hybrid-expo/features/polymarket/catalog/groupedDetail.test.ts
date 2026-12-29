import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { inspectMarket } from '../inspection';
import { navigationFixture } from '../navigationSession.fixture';
import { buildExecutableBuyQuote } from '../orderbookQuote';
import type { PolymarketInspectionTarget } from '../polymarket.navigation';
import { fetchBinaryDetail, sameBinaryTargets, type GroupedDetail } from './details';
import { mapOrderbook } from './reads';
import { binarySelection } from './selection';
import { emptyMarketState } from './stream';

const condition = (n: number) => '0x' + String(n).padStart(64, '0');
function question(n: number, text: string, changes: object = {}) {
  return {
    id: String(n), slug: 'question-' + n, question: text, groupItemTitle: 'Threshold',
    outcomes: ['Yes', 'No'], outcomePrices: ['0.65', '0.35'], active: true, closed: false,
    acceptingOrders: true, version: 'v2', conditionId: condition(n),
    positionIds: [String(n * 10 + 1), String(n * 10 + 2)], clobTokenIds: ['999', '998'],
    endDate: '2099-12-31T12:00:00Z', ...changes,
  };
}
const candidates = [
  question(11, 'Will A win?', { negRisk: true, groupItemTitle: 'A' }),
  question(12, 'Will B win?', { negRisk: true, groupItemTitle: 'B' }),
  question(13, 'Unused', { negRisk: true, active: false }),
  question(14, 'Will C win?', { negRisk: true, groupItemTitle: 'C', closed: true, active: false, resolutionStatus: 'resolved' }),
  question(15, 'Will D win?', { negRisk: true, groupItemTitle: 'D', acceptingOrders: false }),
];
const dates = [
  question(21, 'Deal by May 1, 2099?', { endDate: '2099-05-01T00:00:00Z' }),
  question(22, 'Deal by June 1, 2099?', { endDate: '2099-06-01T00:00:00Z', outcomes: ['No', 'Yes'] }),
  question(23, 'Deal by January 1, 2020?', { endDate: '2020-01-01T00:00:00Z' }),
];
const ranges = [
  question(31, 'Turnout below 50%?'),
  question(32, 'Turnout from 50% inclusive to 55% exclusive?'),
  question(33, 'Turnout at or above 55%?'),
  question(34, 'Turnout at or above 60%?'),
  question(35, 'Turnout at or above 65%?'),
  question(36, 'Turnout at or above 70%?'),
];
const parent = {
  id: '10', title: 'General election', description: 'Only one candidate can win.',
  active: true, closed: false, negRisk: true, markets: candidates,
};
const children = [
  { id: '20', parentEventId: 10, title: 'Deadlines', active: true, closed: false, markets: dates },
  { id: '30', parentEventId: 10, title: 'Turnout', active: true, closed: false, markets: ranges },
];

function sdk(root = parent, events = children) {
  return createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    const path = url.pathname;
    if (path === '/events/keyset') {
      assert.equal(url.searchParams.get('parent_event_id'), '10');
      assert.equal(url.searchParams.get('closed'), 'any');
      return Response.json(url.searchParams.has('after_cursor')
        ? { events: [...events.slice(1), { ...events[0], id: '70', parentEventId: 50 }] }
        : { events: events.slice(0, 1), next_cursor: 'more' });
    }
    const family = [root, ...events];
    if (path.startsWith('/markets/slug/')) {
      for (const event of family) {
        const market = event.markets.find(m => path === '/markets/slug/' + m.slug);
        if (market) return Response.json({ ...market, events: [{ id: Number(event.id) }] });
      }
    }
    const event = family.find(e => path === '/events/' + e.id);
    if (!event) throw Error(path);
    return Response.json(event);
  } });
}

const target: PolymarketInspectionTarget = {
  rootEventId: '10', eventId: '20', marketId: '22', side: 'yes', version: 'v2', conditionId: condition(22), assetId: '221',
};

test('source groups, winner slate, overlapping deadlines and complete range boundaries stay independent', async () => {
  const hit = await inspectMarket(target, undefined, sdk());
  const grouped = hit?.binary?.grouped;
  assert.ok(grouped);
  assert.equal(grouped.eventId, '20');
  const [slate, time, turnout] = grouped.groups;
  assert.deepEqual(grouped.groups.map(group => group.id), ['10', '20', '30']);
  assert.equal(slate.exclusive, true);
  assert.deepEqual(slate.lines.map(line => line.label), ['A', 'B', 'C', 'D']);
  assert.deepEqual(slate.lines.map(line => binarySelection(line.detail, emptyMarketState(), Date.now()).status),
    ['Open', 'Open', 'Resolved', 'Suspended']);
  assert.deepEqual(slate.lines.map(line => line.detail.outcomes[0].probability), [0.65, 0.65, 0.65, 0.65]);
  assert.equal(time.exclusive, false);
  assert.equal(binarySelection(time.lines[0].detail, emptyMarketState(), Date.now()).status, 'Closed, awaiting resolution');
  assert.equal(binarySelection(time.lines[1].detail, emptyMarketState(), Date.now()).status, 'Open');
  const linked = time.lines.find(row => row.key === grouped.selected)!.detail;
  assert.equal(linked.outcomes.find(o => o.side === linked.initial)?.label, 'No');
  assert.deepEqual(linked.outcomes[1].target, target);
  assert.equal(turnout.exclusive, false);
  assert.deepEqual(turnout.lines.map(row => row.detail.question), ranges.map(m => m.question));
  assert.equal(new Set(turnout.lines.map(row => row.key)).size, 6);
  assert.equal(new Set(turnout.lines.flatMap(row => row.detail.outcomes.map(o => o.target?.assetId))).size, 12);
});

test('a group with uncertain exclusivity, cumulative markets or missing rules remains independent', async () => {
  for (const root of [{ ...parent, negRisk: false }, { ...parent, description: '' }, { ...parent, cumulativeMarkets: true }]) {
    const hit = await fetchBinaryDetail('question-11', sdk(root));
    assert.equal(hit?.grouped?.groups[0].exclusive, false);
  }
});

test('reordering preserves a requested child while a missing, replaced or placeholder line never opens a sibling', async () => {
  const initial = await inspectMarket(target, undefined, sdk());
  const reversed = children.map(event => ({ ...event, markets: [...event.markets].reverse() })).reverse();
  const next = await inspectMarket(target, undefined, sdk(parent, reversed));
  assert.ok(initial?.binary && next?.binary);
  assert.equal(sameBinaryTargets(initial.binary, next.binary), true);
  assert.equal(next.binary.grouped?.selected, initial.binary.grouped?.selected);
  assert.deepEqual(next.binary.grouped?.groups, initial.binary.grouped?.groups);
  const missing = [{ ...children[0], markets: dates.slice(0, 1) }, children[1]];
  assert.equal(await inspectMarket(target, undefined, sdk(parent, missing)), null);
  assert.equal(await inspectMarket({ ...target, assetId: '222' }, undefined, sdk()), null);
  assert.equal(await fetchBinaryDetail('question-13', sdk()), null);
  const fromSlug = await fetchBinaryDetail('question-22', sdk());
  assert.equal(fromSlug?.grouped?.selected, initial.binary.grouped?.selected);
  assert.equal(fromSlug?.outcomes[0].target?.rootEventId, '10');
});

async function mount(detail: GroupedDetail) {
  const fixture = navigationFixture();
  const subscribed = new Set<string>();
  let stale = false;
  const useStream = (ids: string[], config: { conditionId: string; enabled: boolean }) => {
    const key = ids.join(',');
    React.useEffect(() => {
      if (!config.enabled) return;
      subscribed.add(key);
      return () => { subscribed.delete(key); };
    }, [key, config.enabled]);
    return {
      ...emptyMarketState(), status: stale ? 'degraded' : 'live', books: Object.fromEntries(ids.map((assetId, i) => [
        assetId, mapOrderbook({ conditionId: config.conditionId, assetId, minOrderSize: '1', tickSize: '0.01',
          asks: [{ price: i ? '0.36' : '0.66', size: '20' }], bids: [] }),
      ])),
    };
  };
  const history = {
    useSelectionHistory: (ids: string[]) => ({
      lines: ids.map(() => [{ t: 10, p: 0.4 }, { t: 20, p: 0.5 }]), loading: false, failed: false,
    }),
  };
  const binary = fixture.load('BinaryQuestion.tsx', {
    '@/lib/format': { formatUsdCompact: String },
    './catalog/selection': { binarySelection },
    './catalog/selectionHistory': history,
    './usePolymarketMarketStream': { usePolymarketMarketStream: useStream },
    './orderbookQuote': { buildExecutableBuyQuote },
    './components/OrderComposerSheet': { OrderComposerSheet: 'Draft' },
    './components/OrderbookView': { OrderbookView: 'Book' },
    './components/MultiLineChart': { MultiLineChart: 'Chart' },
  });
  const { GroupedOutcomeLadder } = fixture.load('components/EventOutcomeLadder.tsx', {
    '../BinaryQuestion': binary, '../catalog/selectionHistory': history, './MultiLineChart': { MultiLineChart: 'Comparison' },
  });
  let retries = 0;
  let tree!: ReactTestRenderer;
  const render = async (data = detail, read = 'ready') => act(async () => {
    const node = React.createElement(GroupedOutcomeLadder, { detail: data, read, retry: () => { retries++; }, attempt: retries });
    if (tree) tree.update(node);
    else tree = create(node);
  });
  await render();
  const press = (label: string) => act(async () => tree.root.findByProps({ children: label }).parent!.props.onPress());
  return { tree, subscribed, press, render, retries: () => retries, degrade: () => { stale = true; } };
}

test('page boundaries, direct row prices, exact No, Compare and refresh use only visible identities', async () => {
  const hit = await inspectMarket(target, undefined, sdk());
  const detail = hit!.binary!.grouped!;
  const { tree, subscribed, press, render, retries, degrade } = await mount(detail);
  const drafts = () => tree.root.findAllByType('Draft' as never);
  const row = (n: number) => tree.root.findByProps({ accessibilityLabel: 'Inspect ' + ranges[n].question });
  const price = (n: number, text = '36¢') =>
    tree.root.findByProps({ accessibilityLabel: 'Buy No ' + text + ' for ' + ranges[n].question }).props;
  try {
    assert.equal(tree.root.findByProps({ accessibilityLabel: 'Inspect No' }).props.accessibilityState.selected, true);
    await press('Turnout');
    assert.equal(subscribed.size, 4);
    const chart = () => tree.root.findByType('Comparison' as never).props.series as { label: string }[];
    assert.equal(chart().length, 3);
    await press('Choose up to three');
    const controls = tree.root.findAllByProps({ accessibilityRole: 'checkbox' });
    await act(async () => controls[0].props.onPress());
    await act(async () => controls[5].props.onPress());
    assert.ok(chart().some(line => line.label === ranges[5].question));
    assert.equal(subscribed.size, 4, 'a hidden comparison uses history without an extra book');
    await press('Done');
    assert.equal(drafts().length, 0);
    await act(async () => price(1).onPress());
    assert.equal(drafts()[0].props.question, ranges[1].question);
    assert.equal(drafts()[0].props.pickLabel, 'No');
    assert.equal(drafts()[0].props.guardrail.blocking, true);
    await act(async () => drafts()[0].props.onClose());
    assert.equal(drafts().length, 0);
    await act(async () => tree.root.findByProps({ accessibilityLabel: 'Buy Yes 66¢ for ' + ranges[0].question }).props.onPress());
    assert.equal(drafts()[0].props.pickLabel, 'Yes');
    assert.equal(drafts()[0].props.question, ranges[0].question);
    await act(async () => drafts()[0].props.onClose());
    await act(async () => row(2).props.onPress());
    assert.equal(row(2).props.accessibilityState.expanded, true);
    assert.equal(tree.root.findByProps({ accessibilityLabel: 'Inspect Yes' }).props.accessibilityState.selected, true);
    await press('Compare outcomes');
    await press('Next');
    assert.equal(subscribed.size, 2);
    assert.equal(subscribed.has('351,352'), true);
    await act(async () => row(5).props.onPress());
    await render({ ...detail, groups: [...detail.groups].reverse() });
    assert.equal(row(5).props.accessibilityState.expanded, true);
    degrade();
    await render();
    assert.equal(price(4, 'Unavailable').disabled, true);
    assert.equal(tree.root.findAllByProps({ children: 'Prices are stale. Buy prices are unavailable.' }).length, 2);
    await render(detail, 'failed');
    assert.equal(price(4, 'Unavailable').disabled, true);
    await press('Refresh failed. Retry');
    assert.equal(retries(), 1);
    const missing = detail.groups.map(group => ({ ...group, lines: group.lines.filter(line => line.detail.question !== ranges[5].question) }));
    await render({ ...detail, groups: missing });
    await press('Retry');
    assert.equal(retries(), 2);
    assert.equal(subscribed.size, 0);
  } finally {
    await act(async () => tree.unmount());
  }
});
