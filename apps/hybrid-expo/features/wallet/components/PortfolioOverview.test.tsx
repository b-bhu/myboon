import { URL } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as history from '../value-history';
import * as token from '../token-history';
import * as scrub from '../../../components/ui/useTimeScrubber';
import { WALLET_PROTOCOL_IDS } from '../wallet.types';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const now = Date.parse('2026-12-22T15:34Z');
function load(path: string, mocks: Record<string, unknown>) {
  const exports: Record<string, React.ComponentType<any>> = {};
  const src = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;
  runInNewContext(src, {
    React,
    Date: class extends Date {
      static now() {
        return now;
      }
    },
    exports,
    AbortController,
    URLSearchParams,
    require: (id: string) => (id === 'react' ? React : mocks[id]),
  });
  return exports;
}
test('zero SOL, disconnected Polymarket, stale private subtotal and public close stay independent through scrub, mask, errors and late reads', async () => {
  const pending: { url: string; signal: AbortSignal; finish: (response: unknown) => void }[] = [];
  const feed = load('../../feed/use-replay.ts', {
    '@/lib/api': {
      resolveApiBaseUrl: () => '',
      fetchWithTimeout: (url: string, { signal }: { signal: AbortSignal }) =>
        new Promise((finish) => pending.push({ url, signal, finish })),
    },
  });
  const { PortfolioOverview } = load('./PortfolioOverview.tsx', {
    '../../feed/use-replay': feed,
    '@/components/MarketCredit': load('../../../components/MarketCredit.tsx',{'react-native':{Text:'Text',View:'View'}}),
    '../value-history': history,
    '../token-history': token,
    '@/components/ui/useTimeScrubber': scrub,
    '@/components/ui/RollingNumber': { default: 'Total' },
    'react-native': {
      Text: 'Text',
      View: 'View',
      Pressable: 'Pressable',
      StyleSheet: { create: (s: unknown) => s },
      useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    },
    'react-native-reanimated': {
      default: { View: 'View' },
      useAnimatedStyle: (fn: () => unknown) => fn(),
      useReducedMotion: () => false,
    },
    'react-native-svg': { SvgXml: 'Mark' },
    './ChainMarks': {},
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
    './WalletChart': { Trace: 'Trace' },
    './WalletRead': { s: {}, Coverage: 'Coverage', Action: 'Action' },
    '@/features/swap/swap.theme': { swapTheme: {} },
    '../app-view/phoenix-top': { usd: (n: number) => '$' + n.toFixed(2) },
  });
  let tree!: ReactTestRenderer;
  let compact = '';
  const props = {
    active: true,
    hidden: false,
    refreshKey: 0,
    scroll: { value: 0 },
    totals: { totalUsd: 1470.28 },
    onCompactValue: (s: string) => {
      compact = s;
    },
    walletSources: Object.fromEntries(
      WALLET_PROTOCOL_IDS.map((id) => [
        id,
        id === 'phoenix'
          ? { status: 'stale', valueUsd: 1470.28, resolvedAt: now }
          : { status: 'idle', valueUsd: null },
      ]),
    ),
    holdings: {
      retry: () => {},
      data: {
        asOf: new Date(now).toISOString(),
        attribution:'Powered by CoinGecko API',
        gaps: [],
        items: [{ symbol: 'ABC', assetKey: 'abc', valueUsd: null, quantityRaw: '12345', decimals: 2 }],
      },
    },
  };
  await act(async () => {
    tree = create(React.createElement(PortfolioOverview, props));
  });
  const text = () => JSON.stringify(tree.toJSON());
  const trace = () => tree.root.findByType('Trace' as never).props;
  const choose = async (p: string) =>
    act(async () => {
      tree.root.findByProps({ children: p }).parent!.props.onPress();
    });
  assert.equal(pending.length, 1);
  assert.equal(pending[0].url, history.solWindow('1D', now).path);
  assert.match(text(), /Loading SOL price/);
  const sample = {
    instrument: 'coin:solana',
    currency: 'USD',
    interval: '1h',
    from: '2026-12-21T14:00Z',
    to: '2026-12-22T15:00Z',
    coverage: 'partial',
    asOf: '2026-12-22T15:00Z',
    attribution: 'CoinGecko',
    points: [
      { time: '2026-12-21T15:00Z', close: 100 },
      { time: '2026-12-22T15:00Z', close: 105 },
    ],
  };
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  await act(async () => pending[0].finish(ok(sample)));
  assert.equal(compact, '$1470.28');
  assert.match(text(), /123.45/);
  assert.match(text(), /Some assets unpriced/);
  assert.match(text(), /Stale/);
  const labels = () =>
    tree.root.findAllByType('Text' as never).map((n) => React.Children.toArray(n.props.children).join(''));
  assert.ok(labels().includes('+5.00%'));
  assert.equal(labels().filter(l=>l==='Powered by CoinGecko API').length,1);
  await act(async () => trace().begin(50, 100));
  assert.ok(labels().includes('Gap'));
  assert.ok(!labels().some(l=>l.includes('%')));
  await act(async () => trace().move(0, 100));
  assert.ok(labels().includes('$100.00'));
  await act(async () => trace().cancel());
  assert.ok(labels().includes('$105.00'));
  assert.equal(compact, '$1470.28');
  await act(async () =>
    tree.update(React.createElement(PortfolioOverview, { ...props, hidden: true, refreshKey: 1 })),
  );
  assert.equal(compact, '••••');
  assert.doesNotMatch(text(), /1470|123.45/);
  let decoded = false;
  const missing = {
    ok: false,
    status: 404,
    json: () => {
      decoded = true;
      throw Error('plain text');
    },
  };
  await act(async () => pending.at(-1)!.finish(missing));
  assert.equal(decoded, false);
  assert.match(text(), /Couldn’t load SOL price · Stale/);
  assert.ok(labels().includes('$105.00'));
  await choose('All');
  await act(async () => pending.at(-1)!.finish(missing));
  assert.ok(labels().includes('Couldn’t load SOL price'));
  assert.doesNotMatch(text(), /105.00/);
  await act(async () => tree.root.findByProps({ label: 'Retry' }).props.onPress());
  const late = pending.at(-1)!;
  await choose('1W');
  assert.equal(late.signal.aborted, true);
  await act(async () => pending.at(-1)!.finish(ok({ ...sample, from: '2026-12-15T14:00Z', points: [] })));
  await act(async () => late.finish(ok(sample)));
  assert.ok(labels().includes('No SOL prices available'));
  await choose('1M');
  const month = {
    ...sample,
    from: '2026-11-22T14:00Z',
    points: [
      { time: '2026-11-22T15:00Z', close: 150 },
      { time: '2026-12-22T15:00Z', close: 100 },
    ],
  };
  await act(async () => pending.at(-1)!.finish(ok(month)));
  assert.equal(trace().trend, '#EF476F');
  assert.ok(labels().includes('-33.33%'));
  await choose('3M');
  await act(async () =>
    pending.at(-1)!.finish(
      ok({
        ...sample,
        interval: '1d',
        from: '2026-09-22T00:00Z',
        to: '2026-12-22T00:00Z',
        points: [{ time: '2026-11-08T00:00Z', close: 73 }],
      }),
    ),
  );
  assert.ok(labels().includes('$73.00'));
  assert.equal(tree.root.findAllByType('Trace' as never).length, 0);
  assert.ok(!labels().some((s) => s.includes('%')));
  await choose('1Y');
  await act(async () => pending.at(-1)!.finish(ok({ ...sample, points: 'bad data' })));
  assert.ok(labels().includes('Couldn’t load SOL price'));
  await act(async () => tree.unmount());
});
