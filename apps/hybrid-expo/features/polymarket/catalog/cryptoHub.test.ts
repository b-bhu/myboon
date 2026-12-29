import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from '../navigationSession.fixture';
import * as nav from '../polymarket.navigation';
import * as hub from './cryptoHub';
import { createPublicClient, MarketResolutionStatus } from '@polymarket/client';
import { client } from './client';
import { assetsOf, combinePages, cryptoGroups, cryptoLine, cryptoPage } from './cryptoHub';
import type { Match } from './model';

function raw(id: string, tags: string[], title = 'Will Bitcoin hit $60,000?') {
  return {
    id, title, slug: 'bitcoin-' + id, active: true, closed: false,
    tags: tags.map((slug, index) => ({ slug, id: String(index + 1) })),
    markets: [{
      id: id + '1', conditionId: '0x' + 'a'.repeat(64), version: 'v2', question: title,
      active: true, closed: false, acceptingOrders: true,
      outcomes: '["Yes","No"]', outcomePrices: '["0.04","0.96"]',
      positionIds: ['101', '102'], clobTokenIds: ['201', '202'],
    }],
  };
}

async function read(events: unknown[]) {
  return (await createPublicClient({ fetch: async () => Response.json({ events }) }).listEvents().firstPage()).items;
}

test('tagged targets, two-ended ranges and launch markets retain independent children and exact links', async () => {
  const tags = ['crypto', 'bitcoin', 'crypto-prices'];
  const range = raw('2', tags, 'Where will Bitcoin close?');
  const [first, second, launch, ambiguous, fake] = await read([
    raw('1', [...tags, 'hit-price']),
    { ...range, markets: [
      { ...range.markets[0], question: 'Will Bitcoin close below $35,000?', groupItemTitle: '<35,000' },
      { ...range.markets[0], id: '22', positionIds: ['501', '502'],
        question: 'Will Bitcoin close between $35,000 and $40,000?', groupItemTitle: '35,000-40,000' },
    ] },
    raw('3', [...tags, 'pre-market', 'hit-price']),
    raw('4', ['crypto', 'bitcoin-cash'], 'Will Bitcoin Cash outperform Bitcoin?'),
    raw('5', ['finance', 'up-or-down']),
  ]);
  const events = [first, second, launch, ambiguous, fake];
  assert.equal(cryptoGroups(events, 'Targets', 'BTC')[0].event.id, '1');
  assert.equal(cryptoGroups(events, 'Targets', 'ETH').length, 0);
  const ranges = cryptoGroups(events, 'Ranges', 'BTC');
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0].markets.length, 2);
  assert.equal(cryptoLine(second, second.markets[1], 0).target?.assetId, '501');
  assert.equal(cryptoLine(second, second.markets[0], 0).probability, 0.04);
  assert.equal(cryptoGroups(events, 'Pre-market', 'ETH')[0].event.id, '3');
  assert.deepEqual(assetsOf(ambiguous), []);
  assert.deepEqual(cryptoGroups(events, 'Events').map(g => g.event.id), ['4']);
  assert.equal(cryptoGroups(events, 'Fast markets').length, 0);
});

test('only a verified series and window can identify a fast round, even when Down is first', async () => {
  const base = raw('91', ['crypto', 'ethereum', 'up-or-down'], 'ETH up or down?');
  const round = { ...base, slug: 'eth-updown-15m-123',
    series: [{ id: '91', slug: 'eth-up-or-down-15m' }],
    startTime: '2026-01-01T00:00:00Z', endDate: '2026-01-01T00:15:00Z',
    markets: [{ ...base.markets[0], outcomes: '["Down","Up"]' }],
  };
  const events = await read([round, { ...round, id: '92', series: [] }, { ...round, id: '93', startTime: null }]);
  const groups = cryptoGroups(events, 'Fast markets', 'ETH');
  assert.equal(groups.length, 1);
  const event = groups[0].event;
  const line = cryptoLine(event, event.markets[0], Date.parse('2026-01-01T00:10Z'));
  assert.equal(line.status, 'Open');
  assert.equal(line.target?.assetId, '102');
  assert.equal(line.target?.side, 'no');
  assert.equal(line.target?.roundSlug, 'eth-updown-15m-123');
  assert.equal(cryptoLine(event, event.markets[0], Date.parse(round.endDate)).status, 'Ended');
  assert.equal(cryptoGroups(events, 'Events').length, 2);
  assert.equal(cryptoLine(events[1], events[1].markets[0], 0).target, null);
  const resolved = { ...event.markets[0], resolution: {
    ...event.markets[0].resolution, resolutionStatus: MarketResolutionStatus.Resolved,
  } };
  assert.equal(cryptoLine(event, resolved, 0).status, 'Closed');
});

test('missing images, missing prices and invalid outcome identity never create fallback orders', async () => {
  const [event] = await read([raw('6', ['crypto', 'solana'])]);
  assert.equal(event.image == null, true);
  assert.deepEqual(assetsOf(event), ['SOL']);
  const market = event.markets[0];
  const unavailable = {
    ...market, state: { ...market.state, acceptingOrders: false },
    outcomes: { ...market.outcomes, yes: { ...market.outcomes.yes, price: undefined, positionId: undefined } },
  } as unknown as Match['markets'][number];
  const line = cryptoLine(event, unavailable, 0);
  assert.equal(line.status, 'Unavailable');
  assert.equal(line.probability, null);
  assert.equal(line.target, null);
});

test('SDK listing pages beyond Discover, deduplicates overlaps and keeps prior items on failure', async t => {
  const requests: URL[] = [];
  const sdk = createPublicClient({
    fetch: async input => {
      requests.push(new URL(input instanceof Request ? input.url : input));
      if (requests.length === 3) throw Error('offline');
      const ids = requests.length === 1 ? ['7', '8'] : ['8', '9'];
      return Response.json({ events: ids.map(id => raw(id, ['crypto'])), next_cursor: 'next-' + requests.length });
    },
  });
  t.mock.method(client, 'listEvents', sdk.listEvents);
  const { signal } = new AbortController();
  const first = await cryptoPage(undefined, signal);
  assert.equal(requests[0].searchParams.get('tag_slug'), 'crypto');
  assert.ok(first.cursor);
  const second = await cryptoPage(first.cursor, signal);
  assert.ok(requests[1].href.includes('next-1'));
  const saved = combinePages(first.items, second.items);
  assert.deepEqual(saved.map(item => item.id), ['7', '8', '9']);
  await assert.rejects(cryptoPage(second.cursor, AbortSignal.abort()));
  assert.equal(saved.length, 3);
});

test('mounted filters restore the exact target and reset the asset on Pre-market; later-page retry retains rows', async t => {
  const events = await read([raw('42', ['crypto', 'bitcoin', 'hit-price', 'crypto-prices'])]);
  const f = navigationFixture();
  let href: unknown;
  f.router.push = route => { href = route; };
  let reads = 0;
  const Screen = f.load('CryptoHub.tsx', {
    './polymarket.navigation': nav,
    './catalog/cryptoHub': {
      ...hub, cryptoPage: async () => {
        reads++;
        if (reads === 2) throw Error('offline');
        return { items: events, cursor: reads === 1 ? 'next' : undefined };
      },
    },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval() {} },
    './PolymarketBrowseShell': {
      BrowseRows: ({ rows }: { rows: { id: string; content: React.ReactNode }[] }) =>
        rows.map(row => React.createElement(React.Fragment, { key: row.id }, row.content)),
    },
  }).CryptoHub as React.ComponentType<Record<string, unknown>>;
  function Host() {
    const [state, setState] = React.useState({ segment: 'Targets', filters: ['BTC'] });
    return React.createElement(Screen, {
      session: { state, update: (patch: typeof state) => setState({ ...state, ...patch }) },
      bottom: 10, remember() {},
    });
  }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Host)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const button = (text: string) => tree.root.findAll(node => node.props.onPress
    && (node.props.accessibilityLabel?.startsWith(text) || node.props.children?.props?.children === text))[0];
  assert.equal(button('BTC').props.accessibilityState.selected, true);
  await act(async () => button('Load more crypto markets').props.onPress());
  await act(async () => button('Will Bitcoin').props.onPress());
  assert.equal((href as ReturnType<typeof nav.getPolymarketInspectionHref>).params.marketId, '421');
  await act(async () => button('Could not load more. Retry').props.onPress());
  assert.equal(reads, 3);
  await act(async () => button('Ranges').props.onPress());
  assert.equal(button('BTC').props.accessibilityState.selected, true);
  await act(async () => button('Fast markets').props.onPress());
  await act(async () => button('Browse BTC rounds').props.onPress());
  assert.deepEqual(JSON.parse(JSON.stringify(href)), {
    pathname: '/markets/polymarket/updown', params: { fastAsset: 'BTC' },
  });
  await act(async () => button('Pre-market').props.onPress());
  assert.equal(button('BTC'), undefined);
  await act(async () => button('Targets').props.onPress());
  assert.equal(button('All').props.accessibilityState.selected, true);
});
