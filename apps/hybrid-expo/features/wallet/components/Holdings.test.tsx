import { phoenixCash } from '../phoenix-cash';
import {assetOwnership, spotProjection} from '../asset-ownership';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { walletSummaryFixture } from '@myboon/shared/wallet-summary';
import type { Holding, WalletHoldings, WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import { MeteoraDataApiClient } from '@myboon/shared/meteora/data-api';
import { mapWalletSummaryApps, holdStaleOnFailedRefresh, type WalletAppSourceStates } from '../wallet-summary.mapping';
import { walletSourcesFromSummary } from '../wallet-sources-from-summary';
import { portfolioScope } from '../wallet.totals';
import type { WalletSourcesState } from '../wallet.types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const outputText = ts.transpileModule(readFileSync(new URL('./Holdings.tsx', import.meta.url), 'utf8'), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.React,
  },
}).outputText;

const ids = ['spot', 'meteora', 'phoenix', 'pacifica', 'polymarket'] as const;
const sampleHolding: Holding = {
  assetKey: 'spl:unknown',
  kind: 'spl',
  mint: 'UnknownMint',
  symbol: null,
  quantityRaw: '100',
  decimals: 2,
  valueUsd: null,
  priceUsd: null,
  move24hPct: null,
  quoteAt: null,
  freshness: 'missing',
  source: 'test',
};

type Props = {
  sources?: WalletSourcesState;
  resolving?: boolean;
  holdingsLoading?: boolean;
  active?: boolean;
  reset?: boolean;
  stalePhoenix?: boolean;
  orderCount?: number;
  holdingsError?: string;
  summary?: typeof walletSummaryFixture | null;
  loading?: boolean;
  error?: string | null;
  holdings?: WalletHoldings | null;
  hidden?: boolean;
  solana?: string | null;
  evm?: string | null;
};

type PoolReads = {
  fetch: typeof fetch;
  positions: WalletMeteoraPosition[] | null;
  hasMore?: boolean;
  loading?: boolean;
  error?: string;
  stale?: boolean;
};

function load(reconcile = assetOwnership, pools?: PoolReads, renderAssetList = false) {
  let positionRetries = 0;
  let tokenRows: Holding[] = [];
  let values: ReadonlyMap<Holding, string | null> | undefined;
  let locked = false;
  const calls: { pages: unknown[]; selected: string[]; tokens: number; opened: string[]; toggled: number; releases: number; retries: number; polymarketProps: Record<string, unknown>[]; perpProps: Record<string, unknown>[]; movePrefills: Record<string, unknown>[]; trayProps: Record<string, unknown>[]; assetProps: Record<string, unknown>[] } = {
    pages: [],
    selected: [],
    tokens: 0,
    opened: [],
    toggled: 0,
    releases: 0,
    retries: 0,
    polymarketProps: [],
    perpProps: [],
    movePrefills: [],
    assetProps: [], trayProps: [],
  };
  let orderCount: number | undefined;
  const native = {
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    StyleSheet: { hairlineWidth: 1, create: (value: unknown) => value },
  };
  const mocks: Record<string, unknown> = {
    '../phoenix-cash': { phoenixCash },
    '../asset-ownership': { assetOwnership: reconcile, spotProjection }, react: React,
    'react-native': native,
    '@expo/vector-icons/MaterialIcons': {default:'MaterialIcon'},
    'react-native-reanimated':{default:{View:'View'},ReduceMotion:{System:0},...Object.fromEntries(['FadeIn','LinearTransition'].map(name=>[name,{duration:()=>({reduceMotion:()=>null})}]))},
    'react-native-svg': { SvgXml: 'SvgXml' },
    './ChainMarks': { SOLANA_MARK_SVG: 'solana' },
    '@/features/home/marketBrandAssets': {
      METEORA_MARK_SVG: 'meteora',
      PACIFICA_MARK_SVG: 'pacifica',
      PHOENIX_MARK_SVG: 'phoenix',
      POLYMARKET_MARK_SVG: 'polymarket',
    },
    '@/features/swap/swap.theme': {
      swapTheme: {
        navy: '#001',
        card: '#112',
        border: '#223',
        text: '#fff',
        dim: '#999',
        gold: '#fc0',
        positive: '#0f0',
      },
    },
    '../wallet.types': { WALLET_PROTOCOL_IDS: ids },
    '../wallet-portfolio.rows': {
      appSummaryLines: () => ({
        phoenix: 'Equity $43,012.40 · 2 positions',
        pacifica: 'Available $9,621.40 · 1 position',
        meteora: '2+ pools · $18.40 fees',
      }),
    },
    '../app-view/PolymarketAppView': {
      PolymarketAppView: function PolymarketStub(props: Record<string, unknown>) {
        calls.polymarketProps.push(props);
        return React.createElement('Text', null, props.compact ? 'Polymarket compact' : 'Polymarket full');
      },
    },
    '@/components/ui/SegmentedControl': {
      default: function SegmentedStub(props: { options: { key: string; label: string }[]; onValueChange: (key: string) => void }) {
        return React.createElement('View', null, ...props.options.map((option) => React.createElement('Pressable', { key: option.key, accessibilityLabel: option.label, onPress: () => props.onValueChange(option.key) }, React.createElement('Text', null, option.label))));
      },
    },
    './AssetTray': { useAssetTray: (props: Record<string, unknown>) => { calls.trayProps.push(props); return {open: () => {},tray:null}; } },
    './AssetHoldings': {
      AssetHoldings: function AssetHoldingsStub(props: Record<string, unknown>) {
        calls.assetProps.push(props);
        return React.createElement('Text', null, 'Asset source lens');
      },
    },
    '../app-view/HoldingCards': {
      h: {
        row: { flexDirection: 'row' },
        label: { color: '#fff' },
        note: { color: '#999' },
        link: { color: '#fc0' },
      },
      usd: (value: number | null | undefined) => (value == null ? '—' : '$' + value.toFixed(2)),
      Link: ({ children, press, disabled }: { children: string; press: () => void; disabled?: boolean }) =>
        React.createElement(
          'Pressable',
          { accessibilityRole: 'button', onPress: press, disabled },
          React.createElement('Text', null, children),
        ),
      LiquidityCards: () => React.createElement('Text', null, 'LP positions'),
    },
    '../app-view/PhoenixHoldingCards': {
      PhoenixHoldingCards: function PerpCardsStub(props: Record<string, unknown>) {
        calls.perpProps.push(props);
        return React.createElement(React.Fragment, null, React.createElement('Text', null, 'Phoenix positions'),
          (props.links as (count?: number) => React.ReactNode)(orderCount));
      },
    },
    '../app-view/useMeteoraPositions': {
      useMeteoraPositions: (owner: string | null) => ({
        positions: pools ? owner ? pools.positions : null : [],
        totalPools: 0,
        hasMore: pools?.hasMore ?? false,
        loading: pools?.loading ?? false,
        error: pools?.error ?? null,
        retry: () => { positionRetries++; },
      }),
    },
    '../app-view/useMeteoraPoolsMeta': {
      useMeteoraPoolsMeta: () => new Map(),
      useMeteoraSplitDetails: () => ({ meta: new Map() }),
    },
  };
  if (pools) {
    // Use the real client and its URL cache for both the shared and retry reads.
    class Client extends MeteoraDataApiClient {
      constructor() {
        super({ fetch: pools!.fetch, maxRetries: 0 });
      }
      override async getPool(...args: Parameters<MeteoraDataApiClient['getPool']>) {
        const result = await super.getPool(...args);
        if (pools!.stale) result.freshness.state = 'stale';
        return result;
      }
    }
    mocks['@myboon/shared/meteora/data-api'] = { MeteoraDataApiClient: Client };
    mocks['@/features/meteora/meteora.client'] = { meteoraClient: new Client() };
    for (const file of ['../app-view/useMeteoraPoolsMeta.ts', './AssetHoldings.tsx']) {
      const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
      });
      const exports = {};
      runInNewContext(code.outputText, { exports, React, require: (id: string) => mocks[id] });
      mocks[file.replace(/\.tsx?$/, '')] = exports;
    }
  } else if (renderAssetList) {
    const code = ts.transpileModule(readFileSync(new URL('./AssetHoldings.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
    }).outputText;
    const list = {};
    runInNewContext(code, { exports: list, React, require: (id: string) => mocks[id] });
    mocks['./AssetHoldings'] = list;
  }
  const loaded = {} as {
    useHoldings: (props: Record<string, unknown>) => {
      header: React.ReactNode; body: React.ReactNode;
      spotValues?: ReadonlyMap<Holding, string | null>; spotLocked: boolean;
    };
  };
  runInNewContext(outputText, { exports: loaded, React, require: (id: string) => mocks[id] });

  function Harness(props: Props) {
    orderCount = props.orderCount;
    const result = loaded.useHoldings({
      assetActions: { solanaConnected: true, owner: 'session', active: props.active ?? true },
      active: props.active ?? true,
      reset: props.reset,
      profile: {
        open: (origin: string) => calls.opened.push('profile:' + origin),
        release: () => calls.releases++,
      },
      holdingsError: props.holdingsError,
      holdingsLoading: props.holdingsLoading,
      resolving: props.resolving,
      sources: props.stalePhoenix ? Object.fromEntries(
        ['spot', 'meteora', 'phoenix', 'polymarket'].map((id) => [id, {status: id === 'phoenix' ? 'stale' : 'ok', resolvedAt: 1}]),
      ) : props.sources,
      solana: props.solana === undefined ? 'sol' : props.solana,
      evm: props.evm === undefined ? 'evm' : props.evm,
      summaryState: {
        summary: props.summary === undefined ? walletSummaryFixture : props.summary,
        loading: props.loading ?? false,
        error: props.error ?? null,
        retry: () => calls.retries++,
      },
      holdings:
        props.holdings === undefined
          ? { asOf: new Date(0).toISOString(), gaps: [], partial: false, items: [] }
          : props.holdings,
      hidden: props.hidden ?? false,
      onSelectApp: (id: string, tab?: string) => calls.opened.push(tab ? id + ':' + tab : id),
      onOpenMove: (prefill: Record<string, unknown>) => calls.movePrefills.push(prefill),
      onToggle: () => calls.toggled++,
      renderTokens: (items: Holding[], _open:unknown, allocation:unknown) => {
        tokenRows = items;
        if (allocation) calls.pages.push(allocation);
        calls.tokens++;
        return React.createElement('Text', null, 'Token list');
      },
      onToken: () => {},
      onFocus: (id: string | null) => calls.selected.push(id ?? ''),
    });
    values = result.spotValues;
    locked = result.spotLocked;
    return React.createElement('View', null, result.header, result.body);
  }

  function mount(props: Props = {}) {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(React.createElement(Harness, props));
    });
    const update = (next: Props) => act(() => tree.update(React.createElement(Harness, next)));
    return { tree, update, calls };
  }
  return { mount, calls, positionRetries: () => positionRetries, spot: () => ({ tokenRows, values, locked }) };
}

function textNodes(tree: ReactTestRenderer) {
  return tree.root.findAllByType('Text' as never).flatMap((node) => {
    const value = node.props.children;
    return (Array.isArray(value) ? value : [value]).filter(
      (part): part is string => typeof part === 'string',
    );
  });
}
function pressable(
  tree: ReactTestRenderer,
  predicate: (node: { props: Record<string, unknown> }) => boolean,
) {
  return tree.root.find((node) => String(node.type) === 'Pressable' && predicate(node as never));
}

test('unpriced Solana holdings remain reachable without a fabricated weight', () => {
  const summary = structuredClone(walletSummaryFixture);
  summary.apps.spot.valueUsd = 0;
  summary.apps.spot.summary!.tokenCount = 1;
  const { mount } = load();
  const { tree } = mount({
    summary,
    holdings: { asOf: new Date(0).toISOString(), gaps: [], partial: true, items: [sampleHolding] },
  });
  const rowText = textNodes(tree);
  assert.ok(rowText.includes('Solana'));
  assert.ok(rowText.includes('Unpriced'));
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'Solana 0.0% of known value' }).length, 0);
  assert.ok(tree.root.findByProps({ accessibilityLabel: 'Expand Solana' }));
});

test('loading and stale errors retain the known rows with retry; empty data stays distinct', () => {
  const { mount } = load();
  const loading = mount({ loading: true });
  assert.ok(textNodes(loading.tree).includes('Updating holdings…'));
  const stale = mount({ error: 'offline' });
  assert.ok(textNodes(stale.tree).includes('Incomplete or stale · Retry'));
  const retryText = stale.tree.root
    .findAllByType('Text' as never)
    .find((node) => node.props.children === 'Incomplete or stale · Retry');
  assert.ok(retryText?.parent);
  act(() => retryText!.parent!.props.onPress());
  assert.equal(stale.calls.retries, 1);
  const empty = mount({ summary: null });
  assert.ok(textNodes(empty.tree).includes('Connect a wallet to view holdings'));
});

function scopedRead(
  summary: typeof walletSummaryFixture,
  previous: WalletAppSourceStates | null = null,
  error: string | null = null,
) {
  const mapped = holdStaleOnFailedRefresh(mapWalletSummaryApps(summary, previous), error);
  const { solana, evm } = summary;
  const scope = portfolioScope(solana, evm, summary, walletSourcesFromSummary(mapped, 'idle'), mapped);
  return { summary: scope.summary, sources: scope.sources, solana, evm, error };
}

test('both lenses distinguish a cold failure from a retained zero and preserve the age during retry', () => {
  const first = structuredClone(walletSummaryFixture);
  const failed = { status: 'unavailable', valueUsd: null, summary: null, error: 'private-provider-error' } as const;
  first.apps.phoenix = failed;
  first.apps.polymarket.valueUsd = 0;
  first.apps.polymarket.summary = null;
  first.fetchedAt = '2026-07-21T10:00:00Z';
  const previous = mapWalletSummaryApps(first);
  const second = structuredClone(first);
  second.apps.polymarket = failed;
  second.fetchedAt = '2026-07-21T11:00:00Z';
  const mixed = scopedRead(second, previous);
  const { tree, calls, update } = load(assetOwnership, undefined, true).mount(mixed);
  const time = new Date(first.fetchedAt).toLocaleString();
  const warning = ['Phoenix unavailable', 'Polymarket stale · ' + time];
  const messages = () => textNodes(tree).filter((s) => /^(Solana|Meteora|Phoenix|Polymarket) (stale|unavailable)/.test(s));
  const retry = () => tree.root.findByProps({ accessibilityLabel: 'Retry holdings' });
  assert.deepEqual(messages(), warning);
  assert.ok(textNodes(tree).includes('Stale · ' + time));
  assert.ok(textNodes(tree).includes('$0.00'));
  act(() => tree.root.findByProps({ accessibilityLabel: 'By asset' }).props.onPress());
  assert.deepEqual(messages(), warning);
  assert.ok(textNodes(tree).includes('Phoenix · Unavailable ↗'));
  assert.doesNotMatch(textNodes(tree).join('|'), /Phoenix stale|private-provider-error/);
  assert.equal(retry().props.accessibilityRole, 'button');
  const press = retry().props.onPress;
  act(() => { press(); press(); });
  assert.equal(calls.retries, 1);
  update({ ...mixed, loading: true, hidden: true });
  assert.deepEqual(messages(), warning);
  assert.ok(textNodes(tree).includes('Updating holdings…'));
  assert.equal(retry().props.accessibilityState.disabled, true);
  assert.equal(retry().props.disabled, true);
  act(() => press());
  assert.equal(calls.retries, 1);
  const spoken = tree.root.findAllByProps({ accessibilityRole: 'button' }).map((n) => n.props.accessibilityLabel);
  assert.doesNotMatch([...spoken, ...textNodes(tree)].join('|'), /\$|%|private-provider-error|0x/);
  second.apps.phoenix = walletSummaryFixture.apps.phoenix;
  update(scopedRead(second, previous));
  assert.deepEqual(messages(), warning.slice(1));
  assert.ok(textNodes(tree).includes('Token list'), 'recovery keeps the asset view');
  assert.equal(retry().props.disabled, false);
  const oldRetry = retry().props.onPress;
  update(scopedRead({ ...second, evm: null }));
  assert.deepEqual(messages(), []);
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'Retry holdings' }).length, 0);
  update({ solana: 'other', summary: null, loading: true });
  act(() => oldRetry());
  assert.equal(calls.retries, 1, 'a removed wallet cannot trigger a retry');
  assert.deepEqual(messages(), []);
  assert.ok(!textNodes(tree).includes('Token list'));
});

test('whole-request failures only name scoped sources and respect each venue timestamp', () => {
  const summary = structuredClone(walletSummaryFixture);
  summary.evm = null;
  const held = mapWalletSummaryApps(summary);
  summary.apps.phoenix = { status: 'unavailable', valueUsd: null, summary: null };
  summary.fetchedAt = '2026-07-21T13:00:00Z';
  const input = scopedRead(summary, held, 'private-error');
  const { tree, update } = load(assetOwnership, undefined, true).mount(input);
  const now = new Date(summary.fetchedAt).toLocaleString();
  const older = new Date(walletSummaryFixture.fetchedAt).toLocaleString();
  const messages = () => textNodes(tree).filter((s) => s.includes(' stale'));
  assert.deepEqual(messages(), ['Solana stale · ' + now, 'Meteora stale · ' + now, 'Phoenix stale · ' + older]);
  act(() => tree.root.findByProps({ accessibilityLabel: 'By asset' }).props.onPress());
  assert.deepEqual(messages(), ['Solana stale · ' + now, 'Meteora stale · ' + now, 'Phoenix stale · ' + older]);
  assert.ok(textNodes(tree).includes('Phoenix · Account equity ↗'));
  update({ ...input, resolving: true });
  assert.doesNotMatch(textNodes(tree).join('|'), /Polymarket stale|Pacifica|private-error/);
  act(() => tree.root.findByProps({ accessibilityLabel: 'By protocol' }).props.onPress());
  for (const resolvedAt of [0, null, -1, 0.1, NaN, Infinity, Number.MAX_VALUE]) {
    input.sources.phoenix.resolvedAt = resolvedAt;
    update(input);
    assert.ok(messages().includes('Phoenix stale'));
    assert.ok(textNodes(tree).includes('Stale'));
    assert.doesNotMatch(textNodes(tree).join('|'), /1970|1969|Invalid Date/);
  }
});

test('detail failures have their own wording and leave healthy Phoenix usable', () => {
  const summary = structuredClone(walletSummaryFixture);
  summary.apps.phoenix.summary!.withdrawableUsdc = 7;
  const read = scopedRead(summary);
  const { tree, calls, update } = load().mount({ ...read, holdingsError: 'private-error' });
  act(() => tree.root.findByProps({ accessibilityLabel: 'Expand Phoenix' }).props.onPress());
  assert.ok(textNodes(tree).includes('Solana token details unavailable'));
  assert.equal(calls.perpProps.at(-1)?.canMove, true);
  assert.doesNotMatch(textNodes(tree).join('|'), /stale|private-error/i);
  update({ ...read, holdingsError: 'offline', holdingsLoading: true });
  assert.equal(tree.root.findByProps({ accessibilityLabel: 'Retry holdings' }).props.disabled, true);
  update(scopedRead(summary, null, 'refresh failed'));
  assert.equal(calls.perpProps.at(-1)?.canMove, false);
  assert.equal(calls.perpProps.at(-1)?.active, true);
  act(() => tree.root.findByProps({ accessibilityLabel: 'Phoenix positions' }).props.onPress());
  act(() => tree.root.findByProps({ accessibilityLabel: 'Phoenix open orders' }).props.onPress());
  assert.deepEqual(calls.opened, ['profile:positions', 'profile:orders']);
  assert.equal(calls.movePrefills.length, 0);
  update(read);
  assert.equal(calls.perpProps.at(-1)?.canMove, true);
  update({ ...read, solana: 'other-owner' });
  assert.ok(textNodes(tree).includes('Phoenix account mismatch'));
  assert.doesNotMatch(textNodes(tree).join('|'), /Phoenix stale/);
});

test('summary failure labels skip resolving and disconnected accounts without hiding another failure', () => {
  const summary = structuredClone(walletSummaryFixture);
  const failed = { status: 'unavailable', valueUsd: null, summary: null } as const;
  summary.apps.phoenix = failed;
  summary.apps.polymarket = failed;
  summary.apps.pacifica = failed;
  const { tree, update } = load().mount({ ...scopedRead(summary), resolving: true });
  assert.ok(textNodes(tree).includes('Resolving…'));
  assert.ok(textNodes(tree).includes('Phoenix unavailable'));
  assert.doesNotMatch(textNodes(tree).join('|'), /Polymarket unavailable|Pacifica/);
  summary.apps.polymarket = { status: 'not_connected', valueUsd: null, summary: null };
  update(scopedRead(summary));
  assert.ok(textNodes(tree).includes('Not connected'));
  assert.doesNotMatch(textNodes(tree).join('|'), /Polymarket unavailable|Polymarket stale/);
});

test('value sorting stays aligned with allocation segment identities', () => {
  const summary = structuredClone(walletSummaryFixture);
  summary.apps.spot.valueUsd = 100_000;
  summary.apps.meteora.valueUsd = 1_000;
  const { mount } = load();
  const { tree } = mount({ summary });
  const names = textNodes(tree);
  assert.ok(names.indexOf('Solana') < names.indexOf('Phoenix'));
  const labels = tree.root
    .findAllByProps({ accessibilityRole: 'button' })
    .map((node) => node.props.accessibilityLabel);
  const total = Object.values(summary.apps).filter(a=>a!==summary.apps.pacifica).reduce(
    (sum, app) => sum + (app.status === 'ok' ? (app.valueUsd ?? 0) : 0),
    0,
  );
  assert.ok(labels.includes(`Solana ${((100_000 / total) * 100).toFixed(1)}% of known value`));
  assert.ok(
    labels.includes(`Phoenix ${((summary.apps.phoenix.valueUsd! / total) * 100).toFixed(1)}% of known value`),
  );
});

test('the dedicated Profile connection path does not require a Wallet summary', () => {
  for (const solana of [null, 'wallet']) {
    const { mount } = load();
    const { tree, calls } = mount({ solana, summary: null, error: 'offline' });
    act(() => tree.root.findByProps({ accessibilityLabel: 'Expand Phoenix' }).props.onPress());
    act(() => tree.root.findByProps({ accessibilityLabel: 'Phoenix positions' }).props.onPress());
    assert.deepEqual(calls.opened, ['profile:positions']);
    act(() => tree.unmount());
  }
});

test('Profile links survive failed legacy reads and a Wallet blur but clear on departure', () => {
  const { mount } = load();
  const summary = structuredClone(walletSummaryFixture);
  summary.apps.phoenix = { status: 'unavailable', valueUsd: null, summary: null };
  const { tree, update, calls } = mount({ summary });
  const open = (label: string) => act(() => tree.root.findByProps({ accessibilityLabel: label }).props.onPress());
  open('Expand Phoenix');
  assert.equal(calls.releases, 1);
  open('Phoenix positions');
  update({ summary, loading: true });
  open('Phoenix open orders');
  const before = calls.perpProps.length;
  update({ summary, active: false });
  assert.equal(calls.perpProps.length, before);
  update({ summary });
  open('Phoenix open orders');
  update({ summary, hidden: true });
  assert.doesNotMatch(textNodes(tree).join('|'), /Positions ↗|Open orders ↗/);
  update({ summary, active: false, reset: true });
  update({ summary });
  assert.doesNotMatch(textNodes(tree).join('|'), /Positions ↗|Open orders ↗/);
  assert.deepEqual(calls.opened, ['profile:positions', 'profile:orders', 'profile:orders']);
  assert.equal(calls.movePrefills.length, 0);
  act(() => tree.unmount());
});

test('the counted orders link works for zero and respects incoming summary P&L', () => {
  const { mount } = load();
  const summary = structuredClone(walletSummaryFixture);
  summary.apps.phoenix.summary!.unrealizedPnlUsd = 5;
  const { tree, update, calls } = mount({ summary, orderCount: 5 });
  act(() => tree.root.findByProps({ accessibilityLabel: 'Expand Phoenix' }).props.onPress());
  assert.ok(textNodes(tree).includes('Open orders (5) ↗'));
  assert.match(textNodes(tree).join(''), /Unrealized P&L \+\$5\.00/);
  update({ summary, orderCount: 0 });
  act(() => tree.root.findByProps({ accessibilityLabel: 'Phoenix open orders (0)' }).props.onPress());
  assert.deepEqual(calls.opened, ['profile:orders']);
  act(() => tree.unmount());
});

test('one expansion slot at a time retains protocol navigation, excluding legacy Pacifica', () => {
  const { mount } = load();
  const { tree, calls } = mount();
  act(() => tree.root.findByProps({ accessibilityLabel: 'Expand Phoenix' }).props.onPress());
  assert.ok(textNodes(tree).includes('Positions ↗'));
  assert.ok(textNodes(tree).includes('Open orders ↗'));
  assert.ok(!textNodes(tree).includes('Pacifica'));
  act(()=>tree.root.findByProps({accessibilityLabel:'Expand Meteora'}).props.onPress());
  assert.equal(textNodes(tree).includes('Open orders ↗'), false);
  act(() =>
    pressable(
      tree,
      (node) =>
        (node.props.children as { props?: { children?: unknown } } | undefined)?.props?.children ===
        'Open Meteora · Recent positions ↗',
    ).props.onPress?.(),
  );
  assert.deepEqual(calls.opened, ['meteora']);
  act(() => tree.root.findByProps({ accessibilityLabel: 'Expand Solana' }).props.onPress());
  assert.equal(calls.tokens, 1);
  assert.ok(textNodes(tree).includes('Open Solana ↗'));
});

test('allocation glide follows horizontal movement, ignores vertical scroll, and tap pin survives release', () => {
  const { mount } = load();
  const { tree, calls } = mount();
  const allocation = tree.root.find(
    (node) =>
      String(node.type) === 'View' && typeof node.props.onMoveShouldSetResponderCapture === 'function',
  );
  act(() => allocation.props.onLayout({ nativeEvent: { layout: { width: 100 } } }));
  act(() => allocation.props.onStartShouldSetResponderCapture({ nativeEvent: { pageX: 0, pageY: 0 } }));
  assert.equal(
    allocation.props.onMoveShouldSetResponderCapture({ nativeEvent: { pageX: 1, pageY: 20 } }),
    false,
  );
  assert.equal(
    allocation.props.onMoveShouldSetResponderCapture({ nativeEvent: { pageX: 20, pageY: 1 } }),
    true,
  );
  act(() => allocation.props.onResponderMove({ nativeEvent: { pageX: 95 } }));
  assert.equal(calls.selected.at(-1), 'spot');
  act(() => allocation.props.onResponderRelease());
  assert.equal(calls.selected.at(-1), '');
  const segment = allocation.find(
    (node) =>
      String(node.type) === 'Pressable' && String(node.props.accessibilityLabel).startsWith('Solana '),
  );
  act(() => segment.props.onPress());
  assert.equal(calls.selected.at(-1), 'spot');
  act(() => allocation.props.onResponderRelease());
  assert.equal(calls.selected.at(-1), 'spot');
});

test('identity and hidden-state changes clear expanded and focused content', async () => {
  const { mount } = load();
  const { tree, update, calls } = mount();
  act(() => tree.root.findByProps({ accessibilityLabel: 'Expand Phoenix' }).props.onPress());
  await act(async () => {
    update({ solana: 'other' });
    await Promise.resolve();
  });
  assert.equal(textNodes(tree).includes('Open orders ↗'), false);
  const phoenixSegment = tree.root
    .findAllByProps({ accessibilityRole: 'button' })
    .find((node) => String(node.props.accessibilityLabel).startsWith('Phoenix '));
  act(() => phoenixSegment?.props.onPress());
  assert.equal(calls.selected.at(-1), 'phoenix');
  await act(async () => {
    update({ solana: 'other', hidden: true });
    await Promise.resolve();
  });
  assert.equal(calls.selected.at(-1), '');
  assert.equal(
    textNodes(tree).some((value) => value.endsWith('%')),
    false,
  );
});

test('expanded Polymarket protocol mounts the compact portfolio with wallet addresses', () => {
  const { mount, calls } = load();
  const { tree, update } = mount({ solana: 'solana-1', evm: 'evm-1' });
  act(() => tree.root.findByProps({ accessibilityLabel: 'Expand Polymarket' }).props.onPress());
  assert.ok(textNodes(tree).includes('Polymarket compact'));
  assert.ok(textNodes(tree).includes('Open Polymarket · Orders ↗'));
  const link = tree.root.findByProps({ children: 'Open Polymarket · Orders ↗' });
  act(() => link.props.press());
  assert.deepEqual(calls.opened, ['polymarket:orders']);
  assert.equal(calls.polymarketProps.length, 1);
  assert.equal(calls.polymarketProps[0].compact, true);
  assert.equal(calls.polymarketProps[0].solana, 'solana-1');
  assert.equal(calls.polymarketProps[0].evm, 'evm-1');
  assert.equal(typeof calls.polymarketProps[0].onOpenMove, 'function');
  update({ solana: 'solana-1', evm: 'evm-1', hidden: true });
  assert.ok(!textNodes(tree).includes('Open Polymarket · Orders ↗'));
  assert.ok(!textNodes(tree).includes('Polymarket compact'));
  act(() => tree.unmount());
});

test('expanded Phoenix shows verified cross cash and passes current wallet, stale lock, and Move source', () => {
  const { mount, calls } = load();
  const summary = structuredClone(walletSummaryFixture);
  summary.solana = 'solana-1';
  Object.assign(summary.apps.phoenix.summary!, { collateralUsd: 11, withdrawableUsdc: 2.5 });
  const { tree, update } = mount({ solana: 'solana-1', summary });
  act(() => tree.root.findByProps({ accessibilityLabel: 'Expand Phoenix' }).props.onPress());
  assert.ok(textNodes(tree).some((value) => value.includes('Available USDC')));
  assert.ok(textNodes(tree).some((value) => value.includes('Unrealized P&L')));
  assert.ok(textNodes(tree).includes('Phoenix positions'));
  assert.ok(textNodes(tree).includes('Open orders ↗'));
  assert.equal(calls.perpProps.length, 1);
  assert.equal(calls.perpProps[0].solana, 'solana-1');
  assert.equal(calls.perpProps[0].active, true);
  assert.equal(calls.perpProps[0].session, 'session');
  assert.equal(calls.perpProps[0].canMove, true);
  assert.ok(textNodes(tree).includes('$2.50'));
  act(() => (calls.perpProps[0].move as () => void)());
  assert.equal(calls.movePrefills.length, 1);
  assert.equal(calls.movePrefills[0].from, 'phoenix');
  for (const change of [{ loading: true }, { stalePhoenix: true }, { error: 'offline' }]) {
    update({ solana: 'solana-1', summary, ...change });
    assert.equal(calls.perpProps.at(-1)?.canMove, false);
    assert.ok(textNodes(tree).includes('$2.50'));
  }
  for (const amount of [0, null, undefined]) {
    summary.apps.phoenix.summary!.withdrawableUsdc = amount;
    update({ solana: 'solana-1', summary });
    assert.equal(calls.perpProps.at(-1)?.canMove, false);
    assert.ok(textNodes(tree).includes(amount === 0 ? '$0.00' : '—'));
  }
});

test('Phoenix cards follow identity changes, lock stale actions, and disappear while balances are hidden', async () => {
  const { mount, calls } = load();
  const { tree, update } = mount({ solana: 'solana-a' });
  act(() => tree.root.findByProps({ accessibilityLabel: 'Expand Phoenix' }).props.onPress());
  assert.equal(calls.perpProps.at(-1)?.solana, 'solana-a');
  await act(async () => {
    update({ solana: 'solana-a', error: 'summary unavailable' });
    await Promise.resolve();
  });
  assert.equal(calls.perpProps.at(-1)?.canMove, false);
  await act(async () => {
    update({ solana: 'solana-b' });
    await Promise.resolve();
  });
  act(() => tree.root.findByProps({ accessibilityLabel: 'Expand Phoenix' }).props.onPress());
  assert.equal(calls.perpProps.at(-1)?.solana, 'solana-b');
  const beforeHidden = calls.perpProps.length;
  await act(async () => {
    update({ solana: 'solana-b', hidden: true });
    await Promise.resolve();
  });
  assert.equal(calls.perpProps.length, beforeHidden, 'hidden balances do not mount private position cards');
  assert.doesNotMatch(textNodes(tree).join('|'), /Phoenix positions/);
});

test('mismatched Meteora marks trigger only one paired retry per asset visit', () => {
  const { mount, calls, positionRetries } = load((...args) => ({
    ...assetOwnership(...args),
    meteoraOutOfSync: true,
  }));
  const { tree, update } = mount();
  const switchTo = (label: string) =>
    act(() => tree.root.findByProps({ accessibilityLabel: label }).props.onPress());
  switchTo('By asset');
  update({ loading: true });
  update({ loading: false });
  assert.equal(calls.retries, 1);
  assert.equal(positionRetries(), 1);
  switchTo('By protocol');
  switchTo('By asset');
  assert.equal(calls.retries, 2);
  assert.equal(positionRetries(), 2);
});

test('Profile return keeps the asset lens and pin until a real departure', () => {
  const { mount, calls } = load();
  const { tree, update } = mount();
  act(() => tree.root.findByProps({ accessibilityLabel: 'By asset' }).props.onPress());
  const last = () => calls.assetProps.at(-1)!;
  act(() => (last().toggle as (id: string) => void)('phoenix'));
  act(() => (last().profile as { open: (source: string) => void }).open('asset'));
  assert.equal(calls.releases, 1);
  assert.deepEqual(calls.opened, ['profile:asset']);
  update({ active: false });
  assert.ok(!textNodes(tree).includes('Asset source lens'));
  update({});
  assert.ok(textNodes(tree).includes('Asset source lens'));
  assert.equal(last().focus, 'phoenix');
  update({ active: false, reset: true });
  update({});
  assert.ok(!textNodes(tree).includes('Asset source lens'));
  assert.ok(tree.root.findByProps({ accessibilityLabel: 'Expand Phoenix' }));
  act(() => tree.unmount());
});

test('By asset isolates per-venue errors and keeps full summary failures global', () => {
  for (const [input, expected] of [
    [{ stalePhoenix: true }, ['phoenix']],
    [{ holdingsError: 'spot offline' }, ['spot']],
    [{ error: 'offline' }, ['meteora', 'phoenix', 'polymarket', 'spot']],
  ] as const) {
    const { mount, calls } = load();
    const { tree } = mount(input);
    act(() => tree.root.findByProps({ accessibilityLabel: 'By asset' }).props.onPress());
    assert.deepEqual(Array.from(calls.trayProps.at(-1)?.stale as Set<string>).sort(), expected);
  }
});

test('By asset keeps protocol total and passes wallet ownership inputs without showing protocol rows', () => {
  const { mount, calls } = load();
  const { tree } = mount();
  const before = textNodes(tree).filter((value) => value === 'By protocol').length;
  assert.ok(before > 0);
  act(() => tree.root.findByProps({ accessibilityLabel: 'By asset' }).props.onPress());
  assert.ok(textNodes(tree).includes('Asset source lens'));
  assert.equal(calls.assetProps.length, 1);
  assert.equal(calls.assetProps[0].truncated, false);
  assert.equal(calls.trayProps.at(-1)?.identity, JSON.stringify(['sol', 'evm']));
  assert.equal(typeof calls.assetProps[0].onAsset, 'function');
  assert.equal(textNodes(tree).includes('Open orders ↗'), false);
});

test('By asset uses the parent connect or retry state before the first summary', () => {
  const disconnected = load();
  const empty = disconnected.mount({ solana: null, evm: null, summary: null });
  act(() => empty.tree.root.findByProps({ accessibilityLabel: 'By asset' }).props.onPress());
  assert.ok(textNodes(empty.tree).includes('Connect a wallet to view holdings'));
  assert.equal(disconnected.calls.assetProps.length, 0);
  assert.equal(textNodes(empty.tree).includes('Asset source lens'), false);

  const connectedError = load();
  const failed = connectedError.mount({ summary: null, error: 'offline' });
  act(() => failed.tree.root.findByProps({ accessibilityLabel: 'By asset' }).props.onPress());
  assert.ok(textNodes(failed.tree).includes('Could not load holdings · Retry'));
  assert.equal(connectedError.calls.assetProps.length, 0);
});

test('holding a segment previews only, and masking preserves the lens without exposing protocol links',async()=>{
  const {mount}=load();
  const {tree,update,calls}=mount();
  const segment=tree.root.find(n=>String(n.type)==='Pressable' && String(n.props.accessibilityLabel).startsWith('Solana '));
  assert.equal(segment.props.delayLongPress,230);
  act(()=>segment.props.onLongPress());
  assert.equal(calls.selected.at(-1),'spot');
  act(()=>segment.props.onPressOut());
  assert.equal(calls.selected.at(-1),'');
  act(()=>tree.root.findByProps({accessibilityLabel:'Expand Solana'}).props.onPress());
  await act(async()=>update({hidden:true}));
  assert.doesNotMatch(textNodes(tree).join('|'),/Open Solana|Token list/);
  await act(async()=>update({hidden:false}));
  assert.match(textNodes(tree).join('|'),/Open Solana/);
  act(()=>tree.root.findByProps({accessibilityLabel:'By asset'}).props.onPress());
  await act(async()=>update({hidden:true}));
  assert.ok(textNodes(tree).includes('Asset source lens'));
  act(()=>tree.unmount());
});

test('summary refresh locks every asset venue, leaving a single ownership read per render', () => {
  let reads = 0;
  const { mount, calls } = load((...args) => {
    reads++;
    return assetOwnership(...args);
  });
  const {tree} = mount({loading:true});
  act(() => tree.root.findByProps({ accessibilityLabel: 'By asset' }).props.onPress());
  const state = calls.trayProps.at(-1)!;
  assert.deepEqual(Array.from(state.refreshing as Set<string>).sort(), ['meteora','phoenix','polymarket','spot']);
  assert.equal(reads,1);
  assert.equal((calls.assetProps[0].model as ReturnType<typeof assetOwnership>).assets, state.assets);
});

test('a managed LP visit keeps expanded dust and pagination through an inactive read gap', () => {
  const { mount, calls } = load();
  const { tree, update } = mount();
  const choose = () => act(() => tree.root.findByProps({accessibilityLabel:'By asset'}).props.onPress());
  const list = () => {
    (calls.assetProps.at(-1)!.renderTokens as (items:Holding[])=>void)([]);
    return calls.pages.at(-1) as import('./HeldTokens').AssetAllocation;
  };
  choose();
  act(()=>list().setPage({dust:true,count:16}));
  update({active:false,summary:null,holdings:null});
  update({});
  assert.deepEqual({...list().page},{dust:true,count:16});
  update({active:false,reset:true});
  update({});
  choose();
  assert.deepEqual({...list().page},{dust:false,count:6});
});

const poolA = '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6';
const poolB = 'EYj9xKw6ZszwpyNibHY7JD5o3QgTVrSdcBp1fMJhrR9o';
const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const rawPool = (address: string) => ({
  address,
  token_x: { address: mint, decimals: 6, symbol: 'USDC', is_verified: true },
  token_y: { address: 'So11111111111111111111111111111111111111112', decimals: 9, symbol: 'SOL', is_verified: true },
});

function poolFixture(twoPools = false, loading = false) {
  const requests: { address: string; respond: (reply: Response) => void }[] = [];
  const positions = ['one', 'two'].map((address, i) => ({
    address, poolAddress: i && twoPools ? poolB : poolA,
    balances: { x: { amount: '70', usd: 70 }, y: { amount: '0', usd: 0 }, totalUsd: 70 },
  })) as WalletMeteoraPosition[];
  const pools: PoolReads = {
    loading,
    positions: loading ? null : positions,
    fetch: (url) => new Promise((respond) => requests.push({ address: String(url).split('/').at(-1)!, respond })),
  };
  const summary = structuredClone(walletSummaryFixture);
  summary.solana = 'sol';
  const addresses = twoPools ? [poolA, poolB] : [poolA];
  const skip = { status: 'not_connected', summary: null, valueUsd: null };
  Object.assign(summary.apps, {
    spot: { status: 'ok', valueUsd: 125.28 },
    phoenix: { status: 'ok', valueUsd: 180, summary: { quoteCollateralUsdc: 180, unrealizedPnlUsd: 0 } },
    polymarket: skip, pacifica: skip,
    meteora: { status: 'ok', valueUsd: 140, summary: {
      totalPools: addresses.length,
      pools: addresses.map((poolAddress) => ({ poolAddress, valueUsd: 140 / addresses.length })),
    } },
  });
  const item = {
    ...sampleHolding, assetKey: 'solana:spl:' + mint, mint, symbol: 'USDC',
    decimals: 6, quantityRaw: '125280000', valueUsd: '125.28',
  };
  const props = { summary, holdings: { items: [item], partial: false, gaps: [], asOf: '' } };
  const { mount, calls, positionRetries } = load(assetOwnership, pools);
  const { tree, update } = mount(props);
  const select = (label = 'By asset') =>
    act(() => tree.root.findByProps({ accessibilityLabel: label }).props.onPress());
  select();
  return {
    requests, pools, positions, summary, select, calls, positionRetries,
    update: (patch: Props = {}) => update({ ...props, ...patch }),
    output: () => textNodes(tree).join(''),
    asset: () => (calls.trayProps.at(-1)!.assets as ReturnType<typeof assetOwnership>['assets'])[0],
    retry: () => tree.root.findByProps({ accessibilityLabel: 'Retry pool details' }).props.onPress as () => void,
    reply: async (index: number, body: unknown) => act(async () => {
      requests[index].respond(body === null ? new Response('', { status: 400 }) : Response.json(body));
    }),
    close: () => act(() => tree.unmount()),
  };
}

test('delay, wrong cached address and repeated retry retain the aggregate until both positions reconcile', async () => {
  const l = poolFixture(false, true);
  assert.equal(l.requests.length, 0);
  assert.match(l.output(), /Loading Meteora token details… · \$140.00/);
  assert.doesNotMatch(l.output(), /Unmatched coverage|unavailable|Retry pool/);
  Object.assign(l.pools, { loading: false, positions: l.positions });
  l.update();
  assert.equal(l.asset().item.valueUsd, '305.28');
  assert.equal(l.requests.length, 1);
  await l.reply(0, rawPool(poolB));
  assert.match(l.output(), /Meteora token details unavailable/);
  const first = l.retry();
  act(() => { first(); first(); });
  assert.equal(l.requests.length, 2);
  assert.match(l.output(), /Loading Meteora token details/);
  await l.reply(1, null);
  act(first);
  assert.equal(l.requests.length, 2);
  act(l.retry());
  await l.reply(2, rawPool(poolA));
  assert.equal(l.asset().item.valueUsd, '445.28');
  assert.equal(l.asset().item.quantityRaw, '445280000');
  assert.equal(l.asset().sources[0].availableRaw, '125280000');
  assert.deepEqual(l.asset().sources.filter((s) => s.position).map((s) => s.availableRaw), [null, null]);
  assert.doesNotMatch(l.output(), /Meteora token details|Retry pool|Unmatched coverage/);
  l.pools.loading = true;
  l.update();
  assert.equal(l.asset().item.valueUsd, '445.28');
  assert.deepEqual(l.requests.map((r) => r.address), [poolA, poolA, poolA]);
  assert.equal(l.calls.retries + l.positionRetries(), 0);
  l.close();
});

test('reverse completion and reordering keep the good pool, then a recovered mark mismatch retries once', async () => {
  const l = poolFixture(true);
  l.pools.stale = true;
  await l.reply(1, rawPool(poolB));
  assert.doesNotMatch(l.output(), /Retry pool/);
  l.pools.stale = false;
  l.positions.reverse();
  l.update({ holdingsError: 'unrelated' });
  await l.reply(0, rawPool(poolA));
  assert.match(l.output(), /Retry pool details/);
  const malformed = rawPool(poolB);
  malformed.token_x.decimals = 1.5;
  act(l.retry());
  await l.reply(2, malformed);
  l.summary.apps.meteora.valueUsd = 141;
  l.update();
  act(l.retry());
  await l.reply(3, rawPool(poolB));
  l.update();
  assert.deepEqual(l.requests.map((r) => r.address), [poolA, poolB, poolB, poolB]);
  assert.match(l.output(), /token split unavailable/);
  assert.doesNotMatch(l.output(), /Retry pool/);
  assert.equal(l.calls.retries, 1);
  assert.equal(l.positionRetries(), 1);
  l.close();
});

test('retained retries cannot start another read after leaving the scope or invalidating positions', async () => {
  const l = poolFixture();
  await l.reply(0, null);
  for (const patch of [{ hidden: true }, { active: false }, { solana: null }, { solana: 'other' }]) {
    const old = l.retry();
    const count = l.requests.length;
    l.update(patch);
    act(old);
    assert.equal(l.requests.length, count);
    assert.doesNotMatch(l.output(), /Retry pool/);
    l.update();
    l.select();
    await l.reply(count, null);
  }
  const old = l.retry();
  const count = l.requests.length;
  l.select('By protocol');
  act(old);
  assert.equal(l.requests.length, count);
  l.select();
  await l.reply(count, null);
  for (const invalid of [
    { hasMore: true }, { error: 'offline' }, { positions: [] },
    { positions: [l.positions[0], l.positions[0]] },
    { positions: [{ ...l.positions[0], balances: undefined }] },
  ]) {
    const before = l.retry();
    const beforeCount = l.requests.length;
    Object.assign(l.pools, invalid);
    l.update();
    act(before);
    assert.equal(l.requests.length, beforeCount);
    assert.doesNotMatch(l.output(), /Retry pool/);
    Object.assign(l.pools, { hasMore: false, error: undefined, positions: l.positions });
    l.update();
    await l.reply(beforeCount, null);
  }
  const last = l.requests.length;
  act(l.retry());
  l.update({ hidden: true });
  await l.reply(last, rawPool(poolA));
  assert.doesNotMatch(l.output(), /Retry pool|140\.00|445\.28/);
  assert.equal(l.requests.length, last + 1);
  l.close();
});

test('a late failed retry cannot displace a new owner’s verified split for the same pool', async () => {
  const l = poolFixture();
  await l.reply(0, null);
  act(l.retry());
  l.summary.solana = 'new';
  l.update({ solana: 'new' });
  l.select();
  await l.reply(2, rawPool(poolA));
  await l.reply(1, null);
  assert.equal(l.asset().item.valueUsd, '445.28');
  assert.doesNotMatch(l.output(), /Retry pool|Meteora token details/);
  assert.equal(l.requests.length, 3);
  l.close();
});

test('expanded Solana and direct detail use the current summary mark in either refresh order', () => {
  const { mount, spot } = load();
  const summary = structuredClone(walletSummaryFixture);
  const mint = 'test-mint';
  const item = { ...sampleHolding, assetKey: 'solana:spl:' + mint, mint, symbol: 'SAME', valueUsd: '1.01' };
  const holdings = { asOf: '', gaps: [], partial: false, items: [item] };
  const token = { mint, balance: 1, symbol: 'SAME', iconUrl: null, priceUsd: 0.99, valueUsd: 0.99 };
  summary.apps.spot = { status: 'ok', valueUsd: 0.99, summary: { tokenCount: 1, tokens: [token] } };
  const { tree, update, calls } = mount({ summary, holdings });
  act(() => tree.root.findByProps({ accessibilityLabel: 'Expand Solana' }).props.onPress());
  const check = (current: Holding, mark: string | null, disabled = false) => {
    assert.equal(spot().tokenRows.length, 1);
    assert.equal(spot().tokenRows[0].valueUsd, mark);
    assert.equal(spot().values?.get(current), mark);
    assert.equal(spot().locked, disabled);
  };
  check(item, '0.99');
  update({ summary, holdings, holdingsError: 'offline' });
  check(item, '0.99', true);
  assert.ok(textNodes(tree).includes('Solana token details unavailable'));
  const retry = tree.root.findByProps({ accessibilityLabel: 'Retry holdings' });
  assert.equal(retry.props.accessibilityRole, 'button');
  assert.equal(retry.props.accessibilityState.disabled, false);
  assert.equal(retry.props.disabled, false);
  act(() => retry.props.onPress());
  assert.equal(calls.retries, 1);
  update({ summary, holdings, holdingsLoading: true });
  check(item, '0.99', true);
  const newer = { ...item, quantityRaw: '200', valueUsd: '1.98' };
  const refreshed = { ...holdings, items: [newer] };
  update({ summary, holdings: refreshed });
  check(newer, null, true);
  Object.assign(token, { balance: 2, valueUsd: 2.02 });
  summary.apps.spot.valueUsd = 2.02;
  update({ summary, holdings: refreshed });
  check(newer, '2.02');
  update({ summary, holdings });
  check(item, null, true);
  Object.assign(token, { balance: 1, priceUsd: 0, valueUsd: 0 });
  summary.apps.spot.valueUsd = 0;
  update({ summary, holdings });
  check(item, '0');
  Object.assign(token, { priceUsd: null, valueUsd: null });
  update({ summary, holdings });
  check(item, null);
  assert.equal(item.valueUsd, '1.01');
  act(() => tree.unmount());
});
