import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from './navigationSession.fixture';
import * as navigation from './polymarket.navigation';
import { createPublicClient } from '@polymarket/client';
import { inspectRound, parseRoundLink } from './inspection';
import { isPolymarketPreviewEnabled } from './navigationSession';

test('preview requires explicit enablement and a partial rich link cannot open a legacy ticket', () => {
  const old = process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW;
  try {
    delete process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW;
    assert.equal(isPolymarketPreviewEnabled(), false);
    const f = navigationFixture();
    let params: Record<string, string> = {};
    const dependencies = {
      'expo-router': { useLocalSearchParams: () => params },
      '@/features/polymarket/navigationSession': { isPolymarketPreviewEnabled },
      '@/features/polymarket/polymarket.navigation': navigation,
      '@/features/polymarket/PolymarketInspectionScreen': { PolymarketInspectionScreen: 'Inspection' },
      '@/features/polymarket/PolymarketDiscoverScreen': 'Home',
      '@/features/polymarket/DetailSession': { DetailSession: 'Legacy' },
      '@/features/polymarket/PolymarketSportDetailScreen': { PolymarketSportDetailScreen: 'Match' },
      '@/features/polymarket/PolymarketMarketDetailScreen': { PolymarketMarketDetailScreen: 'Market' },
    };
    const base = '../../app/markets/polymarket';
    const home = f.load(base + '.tsx', dependencies).default;
    const sport = f.load(base + '/sport/[sport]/[slug].tsx', dependencies).default;
    const market = f.load(base + '/market/[slug].tsx', dependencies).default;
    assert.equal(home().props.preview, false);
    params = { competition: 'epl', date: '2027-01-21', tab: 'matches' };
    assert.equal(home().props.entry, undefined);
    process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW = '1';
    assert.equal(home().props.preview, true);
    assert.deepEqual(JSON.parse(JSON.stringify(home().props.entry)), {
      league: 'epl', date: '2027-01-21', tab: 'matches',
    });
    params = { sport: 'epl', slug: 'epl-liv-eve' };
    assert.equal(sport().props.children.type, 'Match');
    assert.equal(market().props.children.type, 'Market');
    params = { ...params, marketId: '42' };
    for (const route of [home, sport, market]) assert.equal(route().type, 'Inspection');
  } finally {
    if (old === undefined) delete process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW;
    else process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW = old;
  }
});

test('a wallet change discards mounted private details and pending ticket state', async () => {
  const f = navigationFixture();
  const { DetailSession } = f.load('DetailSession.tsx', {
    './navigationSession': { isPolymarketPreviewEnabled: () => true },
    '@/hooks/usePolymarketWallet': {
      usePolymarketWallet: () => ({ signer: f.wallet && { descriptor: { address: f.wallet } } }),
    },
  });
  function Ticket() {
    const [draft, setDraft] = React.useState('');
    return React.createElement('input', { value: draft, onChange: setDraft });
  }
  const render = () => React.createElement(DetailSession, null, React.createElement(Ticket));
  let tree!: ReactTestRenderer;
  f.wallet = 'first';
  await act(async () => { tree = create(render()); });
  for (const wallet of ['second', null]) {
    await act(async () => tree.root.findByType('input').props.onChange('draft'));
    assert.equal(tree.root.findByType('input').props.value, 'draft');
    f.wallet = wallet;
    await act(async () => tree.update(render()));
    assert.equal(tree.root.findByType('input').props.value, '');
  }
  await act(async () => tree.unmount());
});

test('cold Back returns to Discover, warm Back pops to caller and blur clears transient UI', async () => {
  const f = navigationFixture();
  const events: string[] = [];
  const { useDetailBack } = f.load('useDetailBack.ts', {
    './navigationSession': { isPolymarketPreviewEnabled: () => true },
  });
  f.router.canGoBack = () => false;
  f.router.back = () => events.push('pop');
  f.router.replace = href => events.push(String(href));
  function Detail() {
    const back = useDetailBack(() => events.push('clear'));
    return React.createElement('button', { onClick: back });
  }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Detail)); });
  assert.equal(f.hardwareBack(), true);
  f.router.canGoBack = () => true;
  tree.root.findByType('button').props.onClick();
  await act(async () => tree.unmount());
  assert.equal(f.hardwareBack(), false);
  assert.deepEqual(events, ['/markets/polymarket', 'pop', 'clear']);
});

test('an expired carousel window is view-only and a substituted next window is rejected', async () => {
  const slug = 'btc-updown-12345';
  const conditionId = '0x' + '1'.repeat(64);
  const link = { roundSlug: slug, conditionId, upId: '201', downId: '202' };
  assert.deepEqual(parseRoundLink(link), link);
  assert.equal(parseRoundLink({ ...link, side: 'yes' }), null);
  let returned = slug;
  const sdk = createPublicClient({
    fetch: async () => Response.json({
      id: '5', slug: returned, active: true, closed: false,
      startTime: '2026-01-01T12:00:00Z', endDate: '2026-01-01T13:00:00Z',
      markets: [{
        id: '9', version: 'v2', slug, question: 'BTC', outcomes: '["Up","Down"]',
        conditionId, positionIds: ['201', '202'], clobTokenIds: ['101', '102'],
        active: true, closed: false, acceptingOrders: true,
      }],
    }),
  });
  const later = new Date('2026-01-01T13:01:00Z');
  assert.equal((await inspectRound(link, sdk, later))?.status, 'Ended');
  assert.equal(await inspectRound({ ...link, upId: '101' }, sdk, later), null);
  returned = 'btc-updown-23456';
  assert.equal(await inspectRound(link, sdk, later), null);
});
