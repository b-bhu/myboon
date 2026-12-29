import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from '../navigationSession.fixture';
import * as nav from '../polymarket.navigation';
import * as civic from './civic';
import * as politics from './politicsHub';
import * as elections from './electionDirectory';

function event(id: number, tags: string[], closed = false) {
  return {
    id: String(id), title: 'Race ' + id, active: true, closed,
    tags: tags.map((slug, i) => ({ id: String(i + 1), label: slug, slug })),
    markets: [{ id: id + '1', question: 'Question ' + id, active: true, closed, acceptingOrders: true,
      conditionId: '0x' + String(id).padStart(64, '0'), outcomes: ['Yes', 'No'],
      positionIds: [id + '11', id + '12'], clobTokenIds: ['91', '92'], version: 'v2',
      outcomePrices: ['0.32', '0.68'] }],
  };
}
async function sample() {
  const records = [
    event(11, ['politics', 'france', 'elections', 'french-election', 'geopolitics']),
    event(12, ['united-states', 'france', 'congress']), event(13, ['politics', 'unknown']),
    event(14, ['united-states', 'polling'], true),
  ];
  const client = createPublicClient({ fetch: async () => Response.json({ events: records }) });
  return (await client.listEvents({ closed: 'any' }).firstPage()).items;
}

test('a repeated race and overlapping regions stay canonical, unclassified questions remain broad', async () => {
  const events = await sample();
  const rows = civic.civicEvents([...events, events[0]], Date.now());
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0].countries.map(c => c.code), ['FR']);
  assert.deepEqual(rows[1].countries.map(c => c.code), ['US', 'FR']);
  assert.equal(politics.politicalScope(rows[1], 'Government', 'FR'), true);
  assert.equal(politics.politicalScope(rows[1], 'US politics'), true);
  assert.equal(politics.politicalScope(rows[0], 'Geopolitics'), true);
  assert.equal(politics.politicalScope(rows[0], 'Elections', 'US'), false);
  assert.equal(politics.politicalScope(rows[3], 'Public opinion'), true);
  assert.equal(rows[2].countries.length, 0);
  assert.equal(politics.politicalScope(rows[2], 'Overview'), true);
  assert.equal(rows[3].group.lines[0].status, 'Closed');
  assert.equal(politics.candidates(rows).length, 3);
});

test('signed moves compare only the named side of the same asset against a bounded 24-hour sample', async t => {
  const now = Date.now();
  const inputs = politics.candidates(civic.civicEvents(await sample(), now));
  const day = now - 86_400_000;
  const sdk = createPublicClient();
  const assets: string[] = [];
  t.mock.method(sdk, 'listPriceHistory', ({ assetId, end, bucketSeconds }: {
    assetId: string; end: number; bucketSeconds: number;
  }) => {
    assert.equal(end, Math.floor(day / 1000));
    assert.equal(bucketSeconds, 300);
    assets.push(assetId);
    return { firstPage: async () => {
      if (assetId === '1312') throw Error('offline');
      return { items: [{ timestamp: day - 1000, price: assetId === '1112' ? '0.82' : '0.65' }] };
    } };
  });
  const result = await politics.movesFor(inputs, now, new AbortController().signal, sdk);
  assert.deepEqual(assets, ['1112', '1212', '1312']);
  assert.equal(result.failed, true);
  assert.deepEqual(result.missing, [inputs[2]]);
  assert.deepEqual(result.moves.map(m => [m.choice.label, m.delta]), [['No', -14], ['No', 3]]);
  assert.equal(politics.movement(inputs[0], now, []), null);
  assert.equal(politics.movement(inputs[0], now, [{ timestamp: day - 2_000_000, price: '0' }]), null);
  assert.equal(politics.movement(inputs[0], now, [{ timestamp: day, price: '1.01' }]), null);
  assert.equal(politics.movement(inputs[0], now, [{ timestamp: day, price: '0' }])?.delta, 68);
});

test('mounted country and topic survive pagination error, exact No, retry, empty state and Calendar', async t => {
  const f = navigationFixture();
  const items = await sample();
  let href: unknown;
  let finishRetry!: () => void;
  let requests = 0;
  f.router.push = route => { href = route; };
  const models = { ...civic, civicPage: async (tag: string, cursor?: string) => {
    if (tag === 'politics') return { items };
    requests++;
    assert.equal(tag, 'elections');
    if (!cursor) return { items: items.slice(0, 2), cursor: 'next' };
    if (requests === 2) throw Error('unreachable');
    await new Promise<void>(resolve => { finishRetry = resolve; });
    return { items: items.slice(1) };
  } };
  const common = { './polymarket.navigation': nav, './catalog/civic': models };
  const components = f.load('CivicFeed.tsx', {
    ...common, '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval() {} },
  });
  const modules = {
    ...common, './CivicFeed': components,
    './catalog/electionDirectory': elections,
    '@/lib/format': { formatUsdCompact: String },
    './catalog/politicsHub': { ...politics, movesFor: async () => ({ moves: [], failed: false }) },
    './PolymarketBrowseShell': {
      BrowseRows: ({ rows }: { rows: { id: string; content: React.ReactNode }[] }) =>
        rows.map(row => React.createElement(React.Fragment, { key: row.id }, row.content)),
    },
  };
  const screen = f.load('PoliticsHub.tsx', {
    ...modules, './ElectionDirectory': f.load('ElectionDirectory.tsx', modules),
  }).PoliticsHub as React.ComponentType<Record<string, unknown>>;
  function Host() {
    const [state, setState] = React.useState({ segment: 'Overview', filters: [] });
    return React.createElement(screen, {
      session: { state, update: (patch: typeof state) => setState({ ...state, ...patch }) },
      calendarRef: { current: null }, bottom: 10, remember() {},
    });
  }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Host)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const button = (label: string) => tree.root.findAll(n => n.type === ('Pressable' as never) && n.props.accessibilityLabel === label)[0];
  const press = (name: string) => act(async () => { assert.ok(button(name), name); button(name).props.onPress(); });
  await press('France');
  await press('Elections');
  await press('Inspect Question 11, No, 68%');
  assert.deepEqual(href, nav.getPolymarketInspectionHref(civic.civicEvents(items, Date.now())[0].group.lines[0].choices[1].target!));
  await press('More races');
  assert.ok(button('Inspect Question 11, No, Unavailable'));
  await press('Couldn’t load elections. Retry');
  assert.ok(button('Inspect Question 11, No, Unavailable'));
  await act(async () => finishRetry());
  await press('Calendar');
  assert.ok(button('Markets'));
  assert.ok(button('Inspect Question 11, No, 68%'));
  assert.equal(button('Inspect Question 12, No, 68%'), undefined);
  await press('Markets');
  assert.ok(button('France').props.accessibilityState.selected);
  assert.ok(button('Elections').props.accessibilityState.selected);
  await press('Public opinion');
  await press('Browse all politics');
  assert.ok(button('Inspect Question 13, No, 68%'));
  await press('Calendar');
  assert.ok(button('Markets'));
});
