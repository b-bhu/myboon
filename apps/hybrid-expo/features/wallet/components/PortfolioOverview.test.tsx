import { URL } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { walletSummaryFixture, type WalletSummary } from '@myboon/shared/wallet-summary';
import { mapWalletSummaryApps, type WalletAppSourceStates } from '../wallet-summary.mapping';
import { portfolioScope } from '../wallet.totals';
import { walletSourcesFromSummary } from '../wallet-sources-from-summary';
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
function loadPortfolio(feed: unknown) {
  const { PortfolioOverview, UnpricedHoldings } = load('./PortfolioOverview.tsx', {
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
  return function Portfolio({ totals, summary, ...props }: React.ComponentProps<typeof PortfolioOverview>) {
    const coverage = history.balanceCoverage(totals.totalUsd, props.walletSources, props.holdings.data, {
      summary, detailError: props.holdings.error,
    });
    return (
      <>
        <PortfolioOverview {...props} coverage={coverage} />
        {!props.hidden && <UnpricedHoldings coverage={coverage} />}
      </>
    );
  };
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
  const PortfolioOverview = loadPortfolio(feed);
  let tree!: ReactTestRenderer;
  let compact!: history.PortfolioBalance;
  const props = {
    active: true,
    hidden: false,
    refreshKey: 0,
    scroll: { value: 0 },
    totals: { totalUsd: 1470.28 },
    onCompactValue: (s: history.PortfolioBalance) => {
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
  const headlineAndMarket = () => tree.root.findAllByType('View' as never)[0]
    .findAllByType('Text' as never).map((n) => React.Children.toArray(n.props.children).join(''));
  const trace = () => tree.root.findByType('Trace' as never).props;
  const choose = async (p: string) =>
    act(async () => {
      tree.root.findByProps({ children: p }).parent!.props.onPress();
    });
  assert.equal(pending.length, 1);
  assert.equal(pending[0].url, history.solWindow('1D', now).path);
  assert.match(text(), /Loading SOL price/);
  assert.doesNotMatch(headlineAndMarket().join(' '), /123\.45|units · Unpriced/);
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
  assert.equal(compact.text, '$1470.28');
  assert.equal(compact.cue, 'Stale');
  assert.match(text(), /123.45/);
  assert.doesNotMatch(headlineAndMarket().join(' '), /123\.45|units · Unpriced/);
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
  assert.equal(compact.text, '$1470.28');
  assert.equal(compact.cue, 'Stale');
  await act(async () =>
    tree.update(React.createElement(PortfolioOverview, { ...props, hidden: true, refreshKey: 1 })),
  );
  assert.equal(compact.text, '••••');
  assert.equal(compact.status, '');
  assert.equal(compact.cue, '');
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

test('constant equity carries its coverage through compact return, action layout, masking and recovery', async () => {
  const Portfolio = loadPortfolio({});
  let compact!: history.PortfolioBalance;
  let preview!: React.ReactElement;
  let tree!: ReactTestRenderer;
  let action!: ReactTestRenderer;
  let retries = 0;
  const holding = { partial: true, gaps: ['Market enrichment unavailable'], items: [], asOf: 'bad' };
  const common = {
    active: false,
    refreshKey: 0,
    hidden: false,
    scroll: { value: 0 },
    holdings: { retry: () => retries++, loading: false, data: holding },
    onCompactValue: (b: history.PortfolioBalance) => { compact = b; },
    onPreviewChange: (node: React.ReactElement) => { preview = node; },
  };
  const summary = structuredClone(walletSummaryFixture);
  summary.apps.spot = { status: 'ok', summary: { tokens: [], tokenCount: 0 }, valueUsd: 0 };
  summary.apps.meteora.valueUsd = 0;
  summary.apps.meteora.summary = { ...summary.apps.meteora.summary!, pools: [], poolCount: 0, totalPools: 0 };
  summary.apps.phoenix.valueUsd = 12;
  summary.apps.pacifica.valueUsd = 8;
  summary.evm = null;
  const state = (input: WalletSummary, previous?: WalletAppSourceStates) => {
    const mapped = mapWalletSummaryApps(input, previous);
    const scoped = portfolioScope(input.solana, input.evm, input, walletSourcesFromSummary(mapped, 'idle'), mapped);
    return {
      solana: input.solana, evm: input.evm, summary: scoped.summary,
      walletSources: scoped.sources, totals: scoped.totals, legacyFunded: scoped.legacyFunded,
    };
  };
  const render = async (props: object) => {
    const node = React.createElement(Portfolio, { ...common, ...props });
    await act(async () => { if (tree) tree.update(node); else tree = create(node); });
    await act(async () => { if (action) action.update(preview); else action = create(preview); });
  };
  const layout = async (width: number, height: number) => {
    const view = action.root.findByProps({ pointerEvents: 'none' });
    assert.equal(view.props.importantForAccessibility, 'no-hide-descendants');
    assert.equal(view.props.accessibilityElementsHidden, true);
    await act(async () => view.props.onLayout({ nativeEvent: { layout: { width, height } } }));
  };
  const previewText = () => JSON.stringify(action.toJSON());
  const main = () => JSON.stringify(tree.toJSON());
  const fresh = state(summary);
  await render(fresh);
  await layout(390, 250);
  assert.match(previewText(), /Scoped · \$12.00/);
  assert.match(main(), /Excludes Pacifica/);
  assert.doesNotMatch(main(), /Invalid Date|Partial balance|Stale/);

  const unpricedRows = () => tree.root.findAllByType('Text' as never)
    .map((n) => React.Children.toArray(n.props.children).join('')).filter((row) => row.endsWith('units · Unpriced'));
  const inventory = Array.from({ length: 50 }, (_, i) => ({
    ...walletSummaryFixture.apps.spot.summary!.tokens[0], symbol: 'SPL' + i,
    mint: '1'.repeat(31) + '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[i],
    balance: 1.25, priceUsd: null, valueUsd: null,
  }));
  for (const matched of [true, false]) {
    let opening: string[] | undefined;
    for (const count of [1, 50]) {
      const tokens = inventory.slice(0, count);
      const input = structuredClone(summary);
      input.apps.spot.summary = { tokens, tokenCount: count };
      const items = tokens.map(({ mint, symbol }) => ({
        symbol, mint, kind: 'spl', assetKey: 'solana:spl:' + mint,
        valueUsd: null, quantityRaw: matched ? '125' : '876', decimals: 2,
      }));
      const holdings = { ...common.holdings, data: { ...holding, items } };
      await render({ ...state(input), legacyFunded: false, holdings });
      const measured = tree.root.findAllByType('View' as never)[0]
        .findAllByType('Text' as never).map((n) => React.Children.toArray(n.props.children).join(''));
      assert.equal(compact.text, '$12.00');
      assert.match(compact.status, /Some assets unpriced/);
      assert.ok(measured.includes('SOL price'));
      assert.doesNotMatch(measured.join(' ') + previewText(), /units · Unpriced|SPL0|8\.76/);
      if (opening) assert.deepEqual(measured, opening);
      opening = measured;
      assert.deepEqual(unpricedRows(), tokens.map(({ symbol }) => symbol + ' · 1.25 units · Unpriced'));
      await render({ ...state(input), hidden: true, holdings });
      assert.doesNotMatch(main() + previewText(), /SPL0|units · Unpriced|Some assets unpriced/);
      assert.match(main(), /SOL price/);
    }
  }

  const failed = structuredClone(summary);
  failed.apps.phoenix = { status: 'unavailable', summary: null, valueUsd: null };
  const stale = state(failed, mapWalletSummaryApps(summary));
  await render({ ...stale, contracted: true, clearPin: () => {} });
  assert.equal(compact.text, '$12.00');
  assert.match(history.compactBalanceLabel(compact, false), /\$12.00.*Excludes Pacifica.*Stale.*Return to portfolio overview/);
  assert.match(compact.status, /Stale · /);
  assert.ok(compact.status.includes(new Date(summary.fetchedAt).toLocaleString()));
  assert.match(previewText(), /Stale · \$12.00/);
  await layout(152, 52);
  assert.match(previewText(), /Stale/);
  assert.doesNotMatch(previewText(), /\$12/);
  await layout(390, 250);
  await render({ ...fresh, resolving: true });
  assert.match(previewText(), /Resolving · \$12.00/);
  assert.match(compact.status, /Excludes Pacifica.*Resolving Polymarket/);
  await render(fresh);
  assert.match(previewText(), /Scoped · \$12.00/);
  assert.doesNotMatch(compact.status, /Stale|Resolving/);
  await render({ ...fresh, legacyFunded: false });
  assert.equal(compact.status, '');
  assert.equal(compact.cue, '');
  await render({ ...fresh, holdings: { ...common.holdings, error: 'offline' } });
  assert.match(previewText(), /Partial · \$12.00/);
  assert.doesNotMatch(main(), /Invalid Date|Stale/);
  await render(state(failed));
  assert.match(previewText(), /Partial · \$0.00/);
  assert.match(main(), /Partial balance/);
  const empty = structuredClone(summary);
  empty.apps.phoenix = { ...empty.apps.phoenix, valueUsd: 0,
    summary: { ...empty.apps.phoenix.summary!, positions: [], positionCount: 0 } };
  const old = { symbol: 'RETIRED', assetKey: 'solana:spl:X', mint: 'X', kind: 'spl',
    valueUsd: null, decimals: 0, quantityRaw: '20' };
  const previous = { ...common.holdings, data: { ...holding, items: [old] } };
  await render({ ...state(empty), holdings: { ...previous, error: 'failed' } });
  assert.equal(compact.text, '$0.00');
  assert.equal(compact.cue, 'Partial');
  assert.match(previewText(), /Partial · \$0.00/);
  assert.match(main(), /Partial balance/);
  assert.doesNotMatch(main(), /RETIRED|assets unpriced|Portfolio unavailable/);
  const x = { ...walletSummaryFixture.apps.spot.summary!.tokens[0], mint: 'X', balance: 5, valueUsd: 10 };
  empty.apps.spot = { status: 'ok', valueUsd: 10, summary: { tokenCount: 1, tokens: [x] } };
  const units = (quantityRaw: string | undefined) => ({
    ...common.holdings, data: { ...holding, items: [{ ...old, quantityRaw, valueUsd: '40' }] },
  });
  for (const raw of ['20', undefined]) {
    await render({ ...state(empty), legacyFunded: false, holdings: units(raw) });
    assert.equal(compact.text, '$10.00');
    assert.equal(compact.cue, 'Partial');
    assert.match(previewText(), /Partial · \$10.00/);
    assert.match(main(), /Partial balance/);
    assert.doesNotMatch(main(), /RETIRED/);
  }
  await render({ ...state(empty), legacyFunded: false, holdings: units('5') });
  assert.equal(compact.cue, '');
  assert.equal(compact.text, '$10.00');

  // A later DAS read can reverse the price order for equal SOL and wSOL balances.
  const sol = { ...walletSummaryFixture.apps.spot.summary!.tokens[0], symbol: 'SOL', balance: 1, priceUsd: 2, valueUsd: 2 };
  const wrapped = { ...sol, symbol: 'wSOL' };
  const details = (token: typeof sol, price: string) => {
    const kind = token.symbol === 'SOL' ? 'native' : 'spl';
    return { kind, symbol: token.symbol, mint: token.mint, assetKey: 'solana:' + kind + ':' + token.mint,
      quantityRaw: '1000000000', decimals: 9, valueUsd: price, priceUsd: price };
  };
  for (const [priced, unpriced] of [[sol, wrapped], [wrapped, sol]]) {
    const items = [details(unpriced, '2.01'), details(priced, '2')];
    const holdings = { ...common.holdings, data: { ...holding, items } };
    const tokens = [priced, { ...unpriced, priceUsd: null, valueUsd: null }];
    empty.apps.spot = { status: 'ok', valueUsd: 2, summary: { tokenCount: 2, tokens } };
    await render({ ...state(empty), legacyFunded: false, holdings });
    assert.deepEqual(unpricedRows(), [unpriced.symbol + ' · 1 units · Unpriced']);
    assert.equal(compact.text, '$2.00');
    assert.equal(compact.cue, 'Partial');

    empty.apps.spot = { status: 'ok', valueUsd: 4, summary: { tokenCount: 2, tokens: [priced, unpriced] } };
    await render({ ...state(empty), legacyFunded: false, holdings });
    assert.deepEqual(unpricedRows(), []);
    assert.equal(compact.text, '$4.00');
    assert.equal(compact.cue, '');
  }
  await render({ ...stale, hidden: true });
  assert.doesNotMatch(previewText() + main() + history.compactBalanceLabel(compact, true), /12\.00|Pacifica|Stale|Partial/);
  assert.match(previewText(), /••••/);

  const disconnected = state({ ...summary, solana: null });
  await render({ ...disconnected, resolving: true, evm: null });
  assert.match(previewText(), /Loading portfolio/);
  assert.doesNotMatch(previewText() + main(), /12\.00|Pacifica|Stale/);
  await render({ ...disconnected, holdings: { ...common.holdings, loading: true } });
  assert.match(previewText(), /Portfolio unavailable/);
  assert.equal(retries, 0);
  await act(async () => { action.unmount(); tree.unmount(); });
});
