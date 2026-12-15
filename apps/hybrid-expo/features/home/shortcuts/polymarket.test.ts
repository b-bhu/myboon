import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

import * as format from '@/lib/format';
import { tokens } from '@/theme/tokens';
import { loadPredictions } from './polymarket-markets';
import type { ShortcutSection } from './types';

const endDate = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
const bitcoin = {
  slug: 'bitcoin-above-44k-on-december-16-2026',
  question: 'Will the price of Bitcoin be above $44,000 on December 16?',
  endDate, active: true, closed: false, acceptingOrders: true, liquidityNum: 15000,
  volumeNum: 55000, volume24hr: 12000, outcomes: '["No","Yes"]', outcomePrices: '["0.345","0.66"]',
  clobTokenIds: '["111","222"]',
};
const solana = {
  ...bitcoin, slug: 'solana-above-55-on-december-16-2026',
  question: 'Solana above $55 on December 16?', volume24hr: 15000, clobTokenIds: '["333","444"]',
};
const assetEvent = (asset: string) => ({
  active: true, title: asset + ' above ___ on December 16?', id: asset, kind: 'prediction', endDate,
});

async function get(path: string) {
  switch (path) {
    case '/polymarket/search?q=Bitcoin%20above':
      return { events: [
        { ...assetEvent('Bitcoin'), id: 'soon', endDate: new Date(Date.now() + 60_000).toISOString() },
        assetEvent('Bitcoin'),
      ] };
    case '/polymarket/search?q=Solana%20above':
      return { events: [assetEvent('Solana')] };
    case '/polymarket/search?q=Ethereum%20above':
      return { events: [] };
    case '/clob/gamma/events/Bitcoin':
      return { markets: [
        { ...bitcoin, slug: 'bitcoin-above-1', volume24hr: 19000, outcomePrices: ['0.01', '0.99'] },
        bitcoin,
      ] };
    case '/clob/gamma/events/Solana':
      return { markets: [solana] };
    default:
      throw new Error('Unavailable: ' + path);
  }
}

test('ranks active individual thresholds by recent interest and pairs prices by outcome', async () => {
  const { markets, error } = await loadPredictions([], new AbortController().signal, get);
  assert.equal(error, undefined);
  assert.deepEqual(markets.map(row => row.id), ['polymarket:' + solana.slug, 'polymarket:' + bitcoin.slug]);
  assert.equal(markets[1].label, 'Bitcoin above $44,000 on December 16?');
  assert.equal(markets[1].volume, bitcoin.volumeNum);
  assert.equal(markets[1].yes, 0.66);
  assert.equal(markets[1].no, 0.345);
});

test('refreshes both sides in one batch, retaining paired event odds on partial results', async () => {
  const requests: string[] = [];
  const { markets } = await loadPredictions([], new AbortController().signal, async path => {
    if (!path.startsWith('/polymarket/live-prices?')) return get(path);
    requests.push(path);
    return { prices: [
      { tokenId: '222', price: 0.69 }, { tokenId: '111', price: 0.31 }, { tokenId: '444', price: 0.55 },
    ] };
  });
  assert.deepEqual(requests, ['/polymarket/live-prices?tokenIds=222%2C111%2C444%2C333']);
  assert.deepEqual(markets.map(row => [row.yes, row.no]), [[0.66, 0.345], [0.69, 0.31]]);
});

test('limits fallback reads even with duplicate and expired saved slugs', async () => {
  const saved = Array.from({ length: 100 }, (_, i) => 'polymarket:bitcoin-above-' + i);
  const reads: string[] = [];
  const result = await loadPredictions([...saved, ...saved], new AbortController().signal, async path => {
    if (path.includes('/search?')) return { events: [] };
    reads.push(path);
    return { ...bitcoin, endDate: '2001-01-01', slug: path.split('/').pop() };
  });
  assert.equal(reads.length, 6);
  assert.equal(new Set(reads).size, 6);
  assert.deepEqual(result.markets, []);
});

test('restores an exact pin despite search failure and rejects expired or mismatched responses', async () => {
  const saved = 'polymarket:' + bitcoin.slug;
  const { markets, error } = await loadPredictions([saved, 'polymarket:bitcoin-above-other', 'polymarket:solana-above-old'],
    new AbortController().signal, async path => {
      if (path.startsWith('/polymarket/search')) throw new Error('Offline');
      if (path.endsWith('solana-above-old')) return { ...solana, slug: 'solana-above-old', endDate: '2001-01-01' };
      return bitcoin;
    });
  assert.deepEqual(markets.map(row => row.id), [saved]);
  assert.match(error!, /Some questions unavailable/);
});

test('never presents a price from incomplete, illiquid, closed or expired markets', async () => {
  const invalid = [
    { active: false }, { closed: true }, { acceptingOrders: false }, { liquidityNum: 0 },
    { volumeNum: null }, { endDate: 'invalid' }, { endDate: '2001-01-01' },
    { outcomePrices: '[0.5]' }, { outcomePrices: ['0.1', null] }, { outcomes: ['Up', 'Down'] },
    { outcomePrices: 'not-json' }, { outcomePrices: [0, 1] },
  ];
  const result = await loadPredictions([], new AbortController().signal, async path =>
    path === '/clob/gamma/events/Bitcoin' ? { markets: invalid.map(item => ({ ...bitcoin, ...item })) }
      : path.includes('/events/') ? { markets: [] } : get(path),
  );
  assert.deepEqual(result.markets, []);
  assert.match(result.error!, /unavailable/);
});

test('fetches only when active, defaults to one and all three taps open the exact binary detail', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const code = ts.transpileModule(readFileSync(new URL('./polymarket.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const routes: { pathname: string; params: { slug: string } }[] = [];
  const signals: AbortSignal[] = [];
  const mocks: Record<string, unknown> = {
    react: React,
    'expo-router': { useRouter: () => ({ push: (route: typeof routes[number]) => routes.push(route) }) },
    'react-native': {
      Platform: { OS: 'ios' }, Pressable: 'Button', Text: 'Text', View: 'View', StyleSheet: { create: (v: unknown) => v },
      useWindowDimensions: () => ({ width: 340 }),
    },
    'react-native-svg': { __esModule: true, default: 'Svg', Path: 'Path' },
    '@/theme': { tokens },
    '@/lib/format': format,
    './polymarket-markets': {
      loadPredictions(ids: string[], signal: AbortSignal) {
        signals.push(signal);
        return loadPredictions(ids, signal, get);
      },
    },
  };
  const exports = {} as typeof import('./polymarket');
  runInNewContext(code, { exports, React, AbortController, setTimeout, clearTimeout, require: (id: string) => mocks[id] });
  function Screen({ active, all }: { active: boolean; all?: boolean }) {
    const section: ShortcutSection = exports.usePolymarketShortcuts(active);
    return section.render(all ? section.options.map(item => item.id) : section.defaults);
  }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Screen, { active: false })); });
  try {
    assert.equal(signals.length, 0);
    await act(async () => tree.update(React.createElement(Screen, { active: true })));
    const buttons = () => tree.root.findAllByType('Button' as never);
    assert.equal(buttons().length, 3);
    assert.match(buttons()[0].props.accessibilityLabel, /Solana.*66%.*\$15\.0K 24h volume/);
    await act(async () => tree.update(React.createElement(Screen, { active: true, all: true })));
    assert.equal(buttons().length, 6);
    assert.match(buttons()[5].props.accessibilityLabel, /No at 34.5 cents/);
    for (const button of buttons().slice(3)) button.props.onPress();
    assert.equal(routes.length, 3);
    for (const route of routes) {
      assert.equal(route.pathname, '/markets/polymarket/market/[slug]');
      assert.equal(route.params.slug, bitcoin.slug);
    }
  } finally {
    await act(async () => tree.unmount());
  }
  assert(signals[0].aborted);
});
