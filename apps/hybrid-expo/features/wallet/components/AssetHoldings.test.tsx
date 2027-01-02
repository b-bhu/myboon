import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { Holding, WalletMeteoraPosition, WalletSummary } from '@myboon/shared/wallet-summary';
import * as projection from './holding-allocation';
import * as ownership from '../asset-ownership';
import * as sources from '../asset-sources';
import * as positionsView from '../app-view/meteora-positions-view';
import * as detail from '../app-view/holding-detail';
import * as market from '../token-history';
import * as prices from '../token-price';
import * as timeScrubber from '../../../components/ui/useTimeScrubber';
import * as history from '../wallet-history';
import * as mode from '../wallet-mode';
import * as spot from '../app-view/spot-token-list';
import * as phoenix from '../app-view/phoenix-top';
import type { Venue } from '../asset-sources';
import type { useAssetTray, AssetSelection } from './AssetTray';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const skip = { status: 'not_connected', valueUsd: null, summary: null };
const summary = {
  solana: 'wallet-a',
  evm: 'deposit',
  apps: {
    spot: { status: 'ok', valueUsd: 125.28 },
    meteora: {
      status: 'ok',
      valueUsd: 140,
      summary: { totalPools: 1, pools: [{ poolAddress: 'pool', valueUsd: 140 }] },
    },
    phoenix: {
      status: 'ok',
      valueUsd: 180,
      summary: {
        collateralUsd: null,
        quoteCollateralUsdc: 180,
        withdrawableUsdc: 2.5,
        unrealizedPnlUsd: 0,
        positionCount: 1,
      },
    },
    polymarket: skip,
    pacifica: skip,
  },
} as unknown as WalletSummary;
const wallet = {
  assetKey: 'solana:spl:' + mint,
  kind: 'spl',
  mint,
  symbol: 'USDC',
  decimals: 6,
  valueUsd: '125.28',
  quantityRaw: '125280000',
  priceUsd: '1',
  move24hPct: null,
  quoteAt: null,
  freshness: 'fresh',
  source: 'wallet',
} as Holding;
const holdings = { items: [wallet], partial: false, asOf: '', gaps: [] };
const positions = ['position-one', 'position-two'].map((address) => ({
  address,
  poolAddress: 'pool',
  poolName: 'USDC-SOL',
  minPrice: 1,
  maxPrice: 2,
  lowerBinId: 0,
  upperBinId: 2,
  activeBinId: address === 'position-one' ? 0 : 3,
  activePrice: 1.5,
  balances: { x: { amount: '70', usd: 70 }, y: { amount: '0', usd: 0 } },
})) as WalletMeteoraPosition[];
const meta = new Map([
  [
    'pool',
    {
      base: mint,
      quote: 'other',
      baseDecimals: 6,
      quoteDecimals: 8,
      tokenXSymbol: 'USDC',
      tokenYSymbol: 'SOL',
      currentPrice: null,
      baseFeePct: null,
    },
  ],
]);

type Input = {
  poolDetails?: import('../app-view/useMeteoraPoolsMeta').PoolDetailStatus;
  snapshot?: WalletSummary;
  pools?: typeof meta;
  items?: Holding[];
  rows?: WalletMeteoraPosition[];
  stale?: Venue[];
  refreshing?: Venue[];
  owner?: string;
  hidden?: boolean;
  active?: boolean;
  deposit?: string | null;
};

const endTime = Date.parse('2026-12-26T12:00:00Z');
function load(initial: Input = {}, protocol = false, withCharts = false, fontScale = 1) {
  const reads: { instrument: string; finish: (points: (number | null)[] | null) => void; released: boolean }[] = [];
  const routes: { params: { positionAddress: string; poolAddress: string; action: string } }[] = [];
  const moves: { from?: string }[] = [];
  const wallets: Holding[] = [];
  const swaps: string[] = [];
  const opened: string[] = [];
  const transfers: string[] = [];
  const markets: string[] = [];
  const pins: string[] = [];
  let retries = 0;
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': {
      useWindowDimensions: () => ({ width: 390, fontScale }),
      View: 'View',
      Pressable: 'Pressable',
      Text: 'Text',
      Image: 'Image',
      StyleSheet: { create: (styles: unknown) => styles },
      Modal: ({ visible }: { visible: boolean }) => {
        assert.equal(visible, false);
        return null;
      },
    },
    'expo-router': { useRouter: () => ({ push: (target: (typeof routes)[number]) => routes.push(target) }) },
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
    '@/components/MarketCredit': { MarketCredit: 'Credit' },
    '@/components/ui/RollingNumber': { default: 'RollingNumber' },
    '@/components/ui/useTimeScrubber': timeScrubber,
    '@/features/swap/swap.theme': { swapTheme: { error: 'red', positive: 'green', dim: 'gray', gold: 'gold' } },
    '@/features/home/marketBrandAssets': { POLYMARKET_MARK_SVG: 'polymarket' },
    './ChainMarks': { SOLANA_MARK_SVG: 'solana' },
    '@/components/TokenIcon': { TokenIcon: 'TokenIcon' },
    'react-native-svg': {
      default: 'Svg', SvgXml: 'SvgXml', Line: 'Line', Circle: 'Circle', Path: 'Path',
      Defs: 'Defs', LinearGradient: 'LinearGradient', Stop: 'Stop',
    },
    './MarketMarkers': { Guide: 'Guide', Endpoint: 'Endpoint' },
    'react-native-reanimated': { useAnimatedProps: () => ({}) },
    '@/components/ui/SegmentedControl': { default: 'SegmentedControl' },
    '../../feed/use-replay': {
      subscribeHistory: (path: string) => {
        const instrument = new URL(path, 'https://example.invalid').searchParams.get('instrument')!;
        const { promise, resolve, reject } = Promise.withResolvers<unknown>();
        const read = {
          instrument,
          released: false,
          finish(values: (number | null)[] | null) {
            if (!values) return reject(new Error('offline failure'));
            const points = values.flatMap((close, index) => close == null ? [] : [
              { time: new Date(endTime - (23 - index) * 3600000).toISOString(), close },
            ]);
            resolve({ instrument, interval: '1h', currency: 'USD', points });
          },
        };
        reads.push(read);
        return { promise, release: () => { read.released = true; } };
      },
    },
    '@/features/swap/useSwapController': { SOL: { address: market.SOL_ADDRESS }, USDC: { address: mint } },
    '@/features/wallet/wallet-mode': mode,
    './holding-allocation': projection,
    '../asset-ownership': ownership,
    '../asset-sources': sources,
    '../app-view/meteora-positions-view': positionsView,
    '../token-history': market,
    '../token-price': prices,
    '../wallet-history': history,
    '../app-view/spot-token-list': spot,
    '../app-view/phoenix-top': phoenix,
    './holding-detail': detail,
    './WalletChart': {
      TokenChart: 'TokenChart',
      useMarket: (address: string) => {
        markets.push(address);
        return { data: [] };
      },
    },
    './HoldingUpdates': {},
    './WalletHistory': {},
    '@/lib/api': {},
    '@/lib/api-client-session': {},
  };
  function moduleAt(path: string, ext = '.tsx') {
    const js = ts.transpileModule(readFileSync(new URL(path + ext, import.meta.url), 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
      },
    }).outputText;
    const exports: Record<string, unknown> = {};
    runInNewContext(js, {
      React,
      Date: class extends Date { static now() { return endTime; } },
      exports,
      URLSearchParams,
      require: (key: string) => {
        if (key in mocks) return mocks[key];
        if (path === '../app-view/HoldingCards') return {};
        throw new Error('Unexpected import ' + key);
      },
    });
    mocks[path] = exports;
    return exports;
  }
  const analytics = { result: null as Record<string, unknown> | null, paths: [] as (string | null)[] };
  const read = { ...moduleAt('./WalletRead'), useWalletRead: (_owner: string, path: string | null) => {
    analytics.paths.push(path);
    return { loading: false, data: path ? analytics.result : undefined };
  } };
  mocks['./WalletRead'] = mocks['../components/WalletRead'] = read;
  if (withCharts) {
    Object.assign(mocks, {
      'expo-image': { Image: 'RemoteImage' },
      '@/theme': { semantic: { background: {}, text: {} }, tokens: { fontSize: {} } },
      '@/lib/api': { resolveApiBaseUrl: () => 'https://api.invalid' },
      './token-catalog-schedule': { requestCatalog: () => {} },
      '@/lib/token-identity.core': {},
      '@/lib/token-identity.store': { TokenIdentityStore: class {} },
    });
    mocks['@/lib/token-identity'] = moduleAt('../../../lib/token-identity', '.ts');
    mocks['@/components/TokenIcon'] = moduleAt('../../../components/TokenIcon');
  }
  moduleAt('./TokenMark');
  if (withCharts) moduleAt('./WalletChart');
  moduleAt('../app-view/HoldingCards');
  moduleAt('./WalletModeSwitch');
  const { HeldTokens } = (mocks['../components/HeldTokens'] = moduleAt('./HeldTokens'));
  const { WalletPosition } = moduleAt('../app-view/WalletPosition');
  const { AssetHoldings } = moduleAt('./AssetHoldings');
  const useTray = moduleAt('./AssetTray').useAssetTray as typeof useAssetTray;
  let tray: ReturnType<typeof useAssetTray>['tray'] = null;
  function Harness({
    snapshot = summary,
    items = holdings.items,
    rows = positions,
    pools = meta,
    owner = 'wallet-a',
    hidden = false,
    active = true,
    deposit = 'deposit',
    ...input
  }: Input) {
    const stale = new Set(input.stale);
    const refreshing = new Set(input.refreshing);
    const data = { ...holdings, items };
    const model = ownership.assetOwnership(snapshot, data, rows, pools, false, stale);
    const allocation = {
      ...projection.assetSegments(model, projection.initialPage),
      page: projection.initialPage,
      focus: null,
      pinned: null,
      toggle: (id: string) => pins.push(id),
      pressKey: (id: string) => id,
    };
    const [selection, select] = React.useState<AssetSelection | null>(null);
    const panel = useTray({
      actions: {
        selection,
        select,
        owner,
        solanaConnected: true,
        active,
        openLiquidity: (push) => { opened.push('liquidity'); push(); },
        move: (item) => { select(null); wallets.push(item); },
        swap: (key) => { select(null); swaps.push(key); },
        transfer: (m) => { select(null); transfers.push(m); },
      },
      identity: JSON.stringify([owner, deposit]),
      assets: model.assets,
      items,
      holdings: data,
      hidden,
      refreshing,
      stale,
      solana: owner,
      evm: deposit,
      summary: snapshot,
      colors: { spot: 'green', meteora: 'purple', phoenix: 'orange', polymarket: 'blue' },
      openMove: (p) => { select(null); moves.push(p); },
      retry: () => retries++,
    });
    tray = panel.tray;
    if (protocol) {
      const { values, mismatch } = ownership.spotProjection(snapshot.apps.spot, data);
      return React.createElement(
        'View',
        null,
        React.createElement(HeldTokens as React.ComponentType<Record<string, unknown>>, {
          items: Array.from(values, ([item, valueUsd]) => ({ ...item, valueUsd })),
          open: () => {}, hidden, summary: snapshot,
        }),
        !withCharts && React.createElement(WalletPosition as React.ComponentType<Record<string, unknown>>, {
          solana: owner, mint, assetKey: wallet.assetKey, holdings: data,
          hidden, displayValues: values, actionsLocked: mismatch || stale.has('spot'),
          onMove: (item: Holding) => wallets.push(item),
        }),
      );
    }
    return React.createElement(
      'View',
      null,
      React.createElement(AssetHoldings as React.ComponentType<Record<string, unknown>>, {
        poolDetails: input.poolDetails,
        allocation,
        summary: snapshot,
        model,
        profile: { open: (origin: string) => opened.push(origin) },
        onOpenApp: (app: string) => opened.push('legacy:' + app),
        hidden,
        refreshing,
        onAsset: panel.open,
        renderTokens: (tokens: Holding[], open: (item: Holding) => void) =>
          React.createElement(HeldTokens as React.ComponentType<Record<string, unknown>>, {
            items: tokens,
            open,
            hidden,
            summary: snapshot,
            allocation,
          }),
      }),
      tray && React.createElement('Tray', { title: tray.title }, tray.body, tray.footer),
    );
  }
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(React.createElement(Harness, initial));
  });
  const update = (next: Input) =>
    act(() => {
      tree.update(React.createElement(Harness, { ...initial, ...next }));
    });
  const buttons = () => tree.root.findAllByType('Pressable' as never);
  const label = (button: typeof tree.root) =>
    button.props.accessibilityLabel ??
    button
      .findAllByType('Text' as never)
      .map((node) => [node.props.children].flat().join(''))
      .join(' ');
  const find = (text: string) =>
    buttons()
      .reverse()
      .find((b) => label(b) === text || label(b).startsWith(text + ' '));
  const button = (text: string) => {
    const result = find(text);
    assert.ok(result, 'missing ' + text + ' in ' + buttons().map(label));
    return result;
  };
  const press = (text: string) =>
    act(() => {
      button(text).props.onPress();
    });
  const output = () =>
    tree.root
      .findAllByType('Text' as never)
      .map((node) => [node.props.children].flat().join(''))
      .join('|');
  const bar = () => tree.root.findAllByProps({ accessibilityLabel: '3 asset sources' })[0];
  return {
    tree,
    analytics,
    press,
    button,
    find,
    bar,
    output,
    update,
    routes,
    moves,
    wallets,
    swaps,
    transfers,
    markets,
    reads,
    pins,
    opened,
    tray: (): ReturnType<typeof useAssetTray>['tray'] => tray,
    retries: () => retries,
  };
}
const only = (id: Venue): WalletSummary => {
  const result = structuredClone(summary);
  for (const key of ['spot', 'meteora', 'phoenix', 'polymarket'] as const)
    if (key !== id) result.apps[key] = { status: 'not_connected', summary: null, valueUsd: null };
  if (id === 'polymarket')
    result.apps.polymarket = {
      status: 'ok',
      valueUsd: 3,
      summary: {
        cashUsd: 3,
        openPositionCount: 0,
        openPositionsValueUsd: 0,
        readyToCollectUsd: 0,
        totalPnlUsd: 0,
      },
    };
  return result;
};

test('one chooser groups exact units by venue, keeps allocation independent and routes the original holding once', () => {
  const l = load();
  act(() => {
    l.tree.root.findByType('RollingNumber' as never).parent!.props.onPress();
  });
  assert.deepEqual(l.pins, [wallet.assetKey]);
  assert.equal(l.tray(), null);
  l.press('USDC');
  assert.match(l.output(), /445.28 USDC.*\$445.28/);
  assert.equal(l.bar().children.length, 3);
  assert.equal(l.button('Wallet').props.accessibilityState.selected, true);
  assert.match(l.output(), /Meteora\|140 USDC\|\$140.00/);
  assert.equal(l.tray()?.chart?.address, mint);
  const press = l.button('Move').props.onPress;
  act(() => {
    press();
    press();
  });
  assert.deepEqual(l.wallets, [wallet]);
  assert.equal(l.tray(), null);
});

test('exact LP legs survive reorder, preserve selection on Back and reject missing routes', () => {
  const l = load();
  l.press('USDC');
  l.press('Meteora');
  assert.equal(l.tray()?.chart?.address, mint);
  assert.ok(!l.find('Move'));
  assert.match(
    l.output(),
    /USDC in liquidity.*position-one.*70 USDC.*\$70.00.*In range.*position-two.*Out of range/,
  );
  act(() => {
    l.tray()?.back?.();
  });
  assert.equal(l.button('Wallet').props.accessibilityState.selected, true);
  l.press('Phoenix');
  l.press('Meteora');
  act(() => {
    l.tray()?.back?.();
  });
  assert.equal(l.button('Phoenix').props.accessibilityState.selected, true);
  l.press('Meteora');
  l.update({ rows: [...positions].reverse() });
  const exact = l.tree.root.findAllByProps({ accessibilityHint: 'Manage position' })[0].props.onPress;
  act(() => {
    exact();
    exact();
  });
  assert.equal(l.routes.length, 1);
  assert.deepEqual(
    { ...l.routes[0].params },
    { poolAddress: 'pool', positionAddress: 'position-two', action: 'manage' },
  );
  l.press('USDC');
  l.press('Meteora');
  const removed = l.tree.root.findAllByProps({ accessibilityHint: 'Manage position' })[0].props.onPress;
  l.update({ rows: [] });
  act(() => {
    removed();
  });
  assert.equal(l.routes.length, 1);
  assert.deepEqual(l.opened,['liquidity']);
  assert.ok(!l.find('Move'));
  assert.match(l.output(), /Select a source/);
  l.press('Wallet');
  l.press('Swap');
  assert.deepEqual(l.swaps, [mint]);
});

test('Phoenix selection stays across unrelated updates, cannot dispatch during refresh or switch after removal', () => {
  const l = load();
  l.press('USDC');
  l.press('Phoenix');
  l.update({ refreshing: ['meteora'] });
  assert.match(l.output(), /Phoenix · Available to move 2.5 USDC/);
  const old = l.button('Move').props.onPress;
  l.update({ refreshing: ['phoenix'] });
  assert.equal(l.button('Move').props.disabled, true);
  act(() => {
    old();
  });
  l.update({ snapshot: only('spot') });
  assert.ok(!l.find('Move'));
  assert.equal(l.button('Wallet').props.accessibilityState.selected, false);
  assert.equal(l.moves.length, 0);
  l.press('Wallet');
  l.press('Send');
  assert.deepEqual(l.transfers, ['send']);
});

test('single-source Phoenix separates collateral and Move eligibility', () => {
  for (const limit of [2.5, 0, null, undefined]) {
    const snapshot = only('phoenix');
    snapshot.apps.phoenix.summary!.withdrawableUsdc = limit;
    const l = load({ items: [], rows: [], snapshot });
    l.press('USDC');
    assert.ok(
      !l.tree.root.findAllByType('Pressable' as never).some((b) => b.props.accessibilityState?.selected),
    );
    assert.match(l.output(), /180 USDC.*\$180.00/);
    assert.ok(l.output().includes('Available to move ' + (limit == null ? '—' : limit + ' USDC')));
    assert.equal(l.button('Move').props.disabled, !limit);
    l.press('Move');
    assert.equal(l.moves.length, limit ? 1 : 0);
    if (limit) assert.equal(l.moves[0].from, 'phoenix');
  }
});

test('Polymarket cash never takes a mint, market, scrub, allocation or transfer shortcut', () => {
  for (const deposit of ['deposit', 'other', null]) {
    const l = load({ items: [], rows: [], snapshot: only('polymarket'), deposit });
    assert.equal(l.tree.root.findByType('SvgXml' as never).props.xml, 'polymarket');
    assert.doesNotMatch(l.output(), /Drag across|24h change/);
    l.press('pUSD');
    assert.deepEqual(l.markets, []);
    assert.equal(l.tray()?.chart, null);
    assert.match(l.output(), /Polymarket.*3 pUSD/);
    assert.doesNotMatch(l.output(), /pUSD…|Retry chart|Gap|Send|Receive|Swap/);
    l.press('Move');
    assert.equal(l.moves.length, deposit === 'deposit' ? 1 : 0);
    if (l.moves.length) assert.equal(l.moves[0].from, 'polymarket');
  }
  const l = load({ snapshot: only('spot'), items: [{ ...wallet, symbol: 'pUSD' }] });
  l.press('pUSD');
  assert.equal(l.tray()?.direct, true);
  assert.ok(l.markets.includes(mint));
});

test('sole Wallet preserves real detail and guards retained actions when reads fail', () => {
  const l = load({ snapshot: only('spot'), rows: [] });
  l.press('USDC');
  assert.match(l.output(), /Your balance.*125.28 USDC.*History/);
  assert.doesNotMatch(l.output(), /Your position|Back to tokens/);
  assert.equal(l.tray()?.chart?.address, mint);
  assert.equal(l.tree.root.findAllByType('TokenChart' as never).length, 0);
  assert.equal(l.button('Move').props.accessibilityRole, 'button');
  const old = l.button('Move').props.onPress;
  l.update({ stale: ['spot'] });
  act(() => {
    old();
  });
  assert.equal(l.wallets.length, 0);
  l.press('Retry sources');
  assert.equal(l.retries(), 1);
  l.update({});
  l.press('Receive');
  assert.deepEqual(l.transfers, ['receive']);
});

test('sole liquidity starts in management, stale LP stays unsplit, healthy venues remain independent', () => {
  const l = load({ snapshot: only('meteora'), items: [] });
  l.press('USDC');
  assert.equal(l.tray()?.back, undefined);
  assert.match(l.output(), /USDC in liquidity/);
  l.update({ stale: ['meteora'] });
  assert.equal(l.tray(), null);
  assert.match(l.output(), /token split unavailable/);
  const other = load({ stale: ['phoenix'], refreshing: ['meteora'] });
  other.press('USDC');
  other.press('Move');
  assert.deepEqual(other.wallets, [wallet]);
});

test('masking during refresh removes spoken values and proportions, owner or activity change invalidates callbacks', () => {
  for (const next of [{ owner: 'wallet-b' }, { active: false }, { items: [{ ...wallet, decimals: 5 }] }]) {
    const l = load();
    l.press('USDC');
    l.press('Phoenix');
    const old = l.button('Move').props.onPress;
    l.update({ hidden: true, refreshing: ['phoenix'] });
    assert.ok(!l.bar());
    assert.doesNotMatch(JSON.stringify(l.tree.toJSON()), /445\.28|125\.28|2\.5 USDC|180\.00/);
    l.update(next);
    assert.equal(l.tray(), null);
    act(() => {
      old();
    });
    assert.equal(l.moves.length, 0);
  }
});

test('Phoenix residual goes to Profile even when unavailable and masked', () => {
  const snapshot = structuredClone(summary);
  snapshot.apps.phoenix = { status: 'unavailable', valueUsd: null, summary: null };
  const l = load({ snapshot });
  for (const hidden of [false, true]) {
    l.update({ hidden });
    l.press('Phoenix positions · Unavailable');
  }
  assert.deepEqual(l.opened, ['asset', 'asset']);
  assert.equal(l.moves.length, 0);
});

test('retry after source loss never reselects even when the same venue recovers', () => {
  const l = load();
  l.press('USDC');
  l.press('Phoenix');
  const old = l.button('Move').props.onPress;
  l.update({ stale: ['phoenix'] });
  assert.match(l.output(), /Phoenix no longer available/);
  l.press('Retry sources');
  assert.equal(l.retries(), 1);
  l.update({});
  assert.ok(!l.find('Move'));
  act(() => {
    old();
  });
  assert.equal(l.moves.length, 0);
  l.press('Phoenix');
  l.press('Move');
  assert.equal(l.moves[0].from, 'phoenix');
});

test('pending and failed liquidity keep the aggregate once and separate Retry from pinning', () => {
  let retries = 0;
  const l = load({ pools: new Map(), poolDetails: { state: 'loading' } });
  assert.match(l.output(), /Loading Meteora token details… · \$140.00/);
  assert.doesNotMatch(l.output(), /Retry pool|Unmatched coverage|token split unavailable/);
  l.update({ poolDetails: { state: 'failed', retry: () => retries++ } });
  assert.equal(l.output().match(/\$140\.00/g)?.length, 1);
  assert.equal(l.button('Retry pool details').props.accessibilityRole, 'button');
  l.press('Retry pool details');
  assert.equal(retries, 1);
  assert.deepEqual(l.pins, []);
  l.press('Meteora token details unavailable');
  assert.deepEqual(l.pins, ['meteora']);
  l.update({ hidden: true, poolDetails: { state: 'failed', retry: () => retries++ } });
  assert.doesNotMatch(l.output(), /Retry pool|140\.00|305\.28/);
});

test('unpriced wallet held alongside valued positions does not gain a chart valuation', () => {
  const snapshot = structuredClone(summary);
  snapshot.apps.spot.valueUsd = null;
  const l = load({ snapshot, items: [{ ...wallet, valueUsd: null }] });
  l.press('USDC');
  assert.match(l.output(), /\$320.00.*Partial coverage.*Wallet.*Unpriced/);
  l.press('Move');
  assert.equal(l.wallets[0].quantityRaw, '125280000');
});

test('direct SOL detail offers Move only for an unambiguous native holding', () => {
  const wrapped = {
    ...wallet,
    mint: market.SOL_ADDRESS,
    assetKey: 'solana:spl:' + market.SOL_ADDRESS,
    symbol: 'SOL',
    decimals: 9,
  };
  const native = { ...wrapped, kind: 'native' as const, assetKey: 'solana:native:' + market.SOL_ADDRESS };
  const snapshot = only('spot');
  const l = load({ snapshot, items: [wrapped], rows: [] });
  l.press('Wrapped SOL');
  assert.equal(l.tray()?.direct, true);
  assert.ok(!l.find('Move') && !l.find('Swap') && !l.find('Send'));
  l.press('Receive');
  assert.deepEqual(l.transfers, ['receive']);

  l.update({ items: [native] });
  l.press('SOL');
  const retained = l.button('Move').props.onPress;
  const collision = structuredClone(snapshot);
  collision.apps.spot.valueUsd = 250.56;
  l.update({ snapshot: collision, items: [native, wrapped] });
  assert.ok(!l.find('Move') && !l.find('Send'));
  act(() => { retained(); });
  assert.equal(l.wallets.length, 0);
  l.press('Swap');
  assert.deepEqual(l.swaps, [market.SOL_ADDRESS]);
  l.press('Wrapped SOL');
  assert.ok(!l.find('Move') && !l.find('Swap'));
  l.press('Receive');
  assert.deepEqual(l.transfers, ['receive', 'receive']);

  l.update({ items: [native] });
  l.press('SOL');
  l.press('Move');
  assert.deepEqual(l.wallets, [native]);

  const withLp = only('meteora');
  withLp.apps.spot = snapshot.apps.spot;
  const pools = new Map([['pool', {
    ...meta.get('pool')!, base: market.SOL_ADDRESS, baseDecimals: 9, tokenXSymbol: 'SOL',
  }]]);
  l.update({ snapshot: withLp, items: [wrapped], rows: positions, pools });
  l.press('Wrapped SOL');
  assert.equal(l.tray()?.direct, false);
  assert.ok(l.find('Meteora') && !l.find('Move') && !l.find('Swap'));
  l.press('Receive');
  assert.equal(l.transfers.length, 3);
});

function markedSnapshot(mark: number | null = 125.28) {
  const snapshot = only('spot');
  snapshot.apps.spot.valueUsd = mark;
  snapshot.apps.spot.summary = {tokenCount: 1, tokens: [
    {mint, symbol: 'USDC', balance: 125.28, priceUsd: mark === null ? null : 1, valueUsd: mark, iconUrl: null},
  ]};
  return snapshot;
}

const sol: Holding = {
  ...wallet, assetKey: 'solana:native:' + market.SOL_ADDRESS, kind: 'native', mint: market.SOL_ADDRESS,
  symbol: 'SOL', valueUsd: '100', move24hPct: '-2.4',
};
const wrapped: Holding = {
  ...sol, assetKey: 'solana:spl:' + sol.mint, kind: 'spl', valueUsd: '5', move24hPct: '1.5',
};
const lookalike: Holding = {
  ...wallet, assetKey: 'solana:spl:' + 'a'.repeat(32), mint: 'a'.repeat(32), valueUsd: null,
};

test('known marks ignore metadata, other mints require a unique image and retry on URL change', () => {
  const snapshot = markedSnapshot();
  const entries = snapshot.apps.spot.summary!.tokens;
  entries[0].iconUrl = '/wrong';
  entries.push({ ...entries[0], mint: sol.mint }, { ...entries[0], mint: lookalike.mint, iconUrl: '/one' });
  const h = load({ snapshot, items: [sol, wrapped, wallet, lookalike], rows: [] }, false, true);
  const images = () => h.tree.root.findAllByType('RemoteImage' as never);
  assert.deepEqual(h.tree.root.findAllByType('SvgXml' as never).map(n => n.props.xml), ['solana', 'solana']);
  assert.match(h.output(), /Wrapped SOL.*So11…1112/);
  assert.equal(h.tree.root.findByProps({ children: '$' }).parent!.props.style.backgroundColor, '#2775ca');
  assert.equal(images().length, 1);
  assert.equal(images()[0].props.source.uri, 'https://api.invalid/one');
  const fail = images()[0].props.onError;
  act(() => fail());
  assert.equal(images().length, 0);
  assert.match(h.output(), /\bU\b/);
  const next = structuredClone(snapshot);
  next.apps.spot.summary!.tokens[2].iconUrl = '/two';
  h.update({ snapshot: next });
  act(() => fail());
  assert.equal(images()[0].props.source.uri, 'https://api.invalid/two');
  const ambiguous = structuredClone(next);
  ambiguous.apps.spot.summary!.tokens.push({ ...entries[2] });
  h.update({ snapshot: ambiguous });
  assert.equal(images().length, 0);
  act(() => h.tree.unmount());
});

for (const fontScale of [1, 2]) {
  test('the price slot stays reserved while inspecting precise closes at font scale ' + fontScale, async () => {
    const h = load({ snapshot: markedSnapshot(), items: [wallet], rows: [] }, false, true, fontScale);
    const price = 0.9999998765432101;
    await act(async () => h.reads[0].finish(Array(24).fill(price)));
    const chart = () => h.tree.root.findByProps({ accessibilityRole: 'adjustable' }).props;
    const slot = () => h.tree.root.findAllByType('View' as never)
      .find(node => node.props.style?.width === '100%' && node.props.style?.minHeight);
    const reserved = slot()?.props.style.minHeight;
    assert.equal(reserved, fontScale === 1 ? 18 : 72);
    const guide = h.tree.root.findByProps({ children: '24h change' }).parent!;
    const height = guide.props.style.at(-1).minHeight;
    act(() => chart().onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } }));
    assert.match(h.output(), /\$1\.00000/);
    assert.doesNotMatch(h.output(), /999999876543/);
    assert.ok(chart().accessibilityValue.text.endsWith('$' + price));
    assert.equal(slot()?.props.style.minHeight, reserved);
    assert.equal(guide.props.style.at(-1).minHeight, height);
    act(() => h.tree.unmount());
  });
}

for (const protocol of [false, true]) {
  test('daily change survives unavailable history in ' + (protocol ? 'Solana' : 'By asset'), async () => {
    const h = load({ snapshot: markedSnapshot(100), items: [{ ...sol, move24hPct: '-3.25' }], rows: [] }, protocol, true);
    assert.match(h.output(), /-3\.25%/);
    await act(async () => h.reads[0].finish(null));
    assert.match(h.output(), /Retry chart.*-3\.25%/);
    h.press('Retry chart for SOL');
    assert.match(h.output(), /-3\.25%/);
    await act(async () => h.reads[1].finish([]));
    assert.match(h.output(), /Retry chart.*-3\.25%/);
    assert.doesNotMatch(h.output(), /Gap|Drag across a chart/);
    act(() => h.tree.unmount());
  });

  test('only removing the dragged chart ends comparison in ' + (protocol ? 'Solana' : 'By asset'), async () => {
    const h = load({ snapshot: markedSnapshot(230.28), items: [sol, wallet, wrapped], rows: [] }, protocol, true);
    await act(async () => h.reads.forEach((read) => read.finish(Array(24).fill(1))));
    const gesture = () => h.tree.root.findByProps({ accessibilityLabel: 'SOL price' }).props;
    const left = { nativeEvent: { locationX: 0 } };
    act(() => gesture().onResponderGrant(left));
    const delayedMove = gesture().onResponderMove;
    h.update({ snapshot: markedSnapshot(225.28), items: [wallet, sol] });
    assert.match(h.output(), /Market prices · /);
    h.update({ snapshot: markedSnapshot(), items: [wallet] });
    assert.match(h.output(), /Drag across a chart\|24h change/);
    act(() => delayedMove(left));
    assert.doesNotMatch(h.output(), /Market prices · /);
    act(() => h.tree.unmount());
  });

  test('shared 24h comparison in ' + (protocol ? 'Solana' : 'By asset') + ' keeps current values and truthful gaps', async () => {
    const items = [sol, { ...wallet, move24hPct: '-0.004' }, wrapped, lookalike];
    const snapshot = markedSnapshot(230.28);
    const h = load({ snapshot, items, rows: [] }, protocol, true);
    const charts = () => h.tree.root.findAllByProps({ accessibilityRole: 'adjustable' });
    const chart = (name: string) => charts().find(n => n.props.accessibilityLabel.startsWith(name))!;
    const path = (name: string) => chart(name).findByType('Path' as never).props;
    const marker = (name: string) => chart(name).findAllByType('Endpoint' as never)[0]?.props;
    const current = () => h.tree.root.findAllByType('RollingNumber' as never).map(n => n.props.value);
    const initial = current();
    assert.deepEqual(initial, ['$125.28', '$100.00', '$5.00', 'Unpriced']);
    const read = (instrument: string) => h.reads.find(r => r.instrument === instrument)!;
    assert.equal(h.reads.length, 4);
    assert.doesNotMatch(h.output(), /24h change|Gap|Retry chart/);
    await act(async () => {
      read('coin:solana').finish(Array.from({ length: 24 }, (_, i) => 120 - i));
      read('solana:token:' + wallet.mint).finish([null, ...Array(23).fill(1)]);
      read('solana:token:' + lookalike.mint).finish(Array(24).fill(2));
    });
    assert.equal(charts().length, 3);
    assert.match(h.output(), /Drag across a chart\|24h change/);
    assert.equal(path('SOL').stroke, 'red');
    assert.equal(path('USDC · EPjF').stroke, 'gray');
    assert.equal(path('USDC · aaaa').stroke, 'gray');
    assert.equal(marker('SOL').cx, 356);
    assert.match(h.output(), /-2.40%/);
    assert.match(h.output(), /\|0.00%/);
    assert.doesNotMatch(h.output(), /-0\.00%/);
    assert.match(h.output(), /\+1\.50%/);
    const event = (x: number, y = 0) => ({ nativeEvent: { pageX: x, locationX: x, pageY: y } });
    const gesture = () => chart('SOL').props;
    act(() => gesture().onLayout({ nativeEvent: { layout: { width: 90 } } }));
    assert.equal(gesture().onStartShouldSetResponder(event(20)), false);
    assert.equal(gesture().onMoveShouldSetResponder(event(21, 20)), false);
    assert.equal(gesture().onMoveShouldSetResponder(event(0, 1)), true);
    act(() => gesture().onResponderGrant(event(0)));
    assert.match(h.output(), /Market prices · /);
    assert.equal(marker('SOL').cx, 4);
    assert.equal(marker('SOL').fill, 'gold');
    assert.equal(marker('USDC · EPjF'), undefined);
    assert.equal(chart('USDC · EPjF').findByType('Line' as never).props.x1, 4);
    assert.equal((h.output().match(/Gap/g) ?? []).length, 1);
    const first = new Date(endTime - 23 * 3600000).toLocaleString();
    assert.equal(gesture().accessibilityValue.text, first + ' · $120');
    assert.match(h.output(), /\$120\.00/);
    assert.equal(chart('USDC · EPjF').props.accessibilityValue.text, first + ' · Gap');
    assert.equal(chart('USDC · aaaa').props.accessibilityValue.text, first + ' · $2');
    assert.deepEqual(current(), initial);
    await act(async () => read('solana:token:' + wrapped.mint).finish(null));
    assert.equal((h.output().match(/Gap/g) ?? []).length, 1);
    assert.doesNotMatch(h.output(), /\+1\.50%/);
    h.press('Retry chart for Wrapped SOL');
    assert.equal(h.reads.length, 5);
    assert.doesNotMatch(h.output(), /Retry chart/);
    await act(async () => h.reads.at(-1)!.finish([]));
    h.press('Retry chart for Wrapped SOL');
    await act(async () => h.reads.at(-1)!.finish(Array(24).fill(90)));
    assert.equal(path('Wrapped SOL').stroke, 'green');
    assert.equal(marker('Wrapped SOL').cx, 4);
    act(() => gesture().onResponderMove(event(45.5)));
    const interior = 4 + 352 * 12 / 23;
    for (const node of charts()) {
      assert.equal(node.findByType('Endpoint' as never).props.cx, interior);
      assert.equal(node.findByType('Line' as never).props.x1, interior);
    }
    assert.equal(path('SOL').stroke, 'red');
    act(() => gesture().onResponderMove(event(90)));
    assert.match(gesture().accessibilityValue.text, /\$97$/);
    act(() => gesture().onResponderTerminate());
    assert.match(h.output(), /24h change.*\+1.50%/);
    act(() => gesture().onResponderGrant(event(1)));
    act(() => gesture().onResponderRelease());
    assert.match(h.output(), /24h change/);
    const step = (actionName: string) => act(() => gesture().onAccessibilityAction({ nativeEvent: { actionName } }));
    step('decrement');
    h.update({ refreshing: ['spot'] });
    assert.match(gesture().accessibilityValue.text, /\$98$/);
    step('activate');
    assert.equal(gesture().accessibilityValue.text, '24h change -2.40%');
    step('decrement');
    h.update({ hidden: true });
    assert.equal(charts().length, 0);
    assert.doesNotMatch(h.output(), /Market prices|24h change|%|Gap|\$98/);
    h.update({});
    assert.equal(gesture().accessibilityValue.text, '24h change -2.40%');
    assert.deepEqual(current(), initial);
    assert.equal(h.reads.length, 6);
    step('decrement');
    h.update({ snapshot: { ...snapshot, solana: 'new owner' } });
    assert.equal(gesture().accessibilityValue.text, '24h change -2.40%');
    act(() => h.tree.unmount());
  });
}

test('a replaced instrument cannot contribute a chart or guide through a late history', async () => {
  const h = load({ snapshot: markedSnapshot(), items: [sol], rows: [] }, false, true);
  h.update({ items: [wallet] });
  assert.ok(h.reads[0].released);
  await act(async () => h.reads[0].finish([120]));
  assert.doesNotMatch(h.output(), /Drag across|24h change|120/);
  await act(async () => h.reads[1].finish([]));
  assert.match(h.output(), /Retry chart/);
  assert.doesNotMatch(h.output(), /24h change|Gap/);
  act(() => h.tree.unmount());
});

test('one current Wallet mark survives detail and refresh', () => {
  const h = load({snapshot: markedSnapshot(), items: [{...wallet, valueUsd: '125.26'}]});
  h.press('USDC');
  const values = () => [
    ...h.tree.root.findAllByType('RollingNumber' as never).map(n => [n.props.value, n.props.accessibilityLabel]),
    ...h.tree.root.findAllByType('Text' as never).filter(n => n.props.accessibilityLabel?.startsWith('USDC '))
      .map(n => [n.props.children, n.props.accessibilityLabel]),
  ];
  const both = (mark: string) => [[mark, 'USDC '+mark], [mark, 'USDC '+mark]];
  assert.deepEqual(values(), both('$125.28'));
  h.update({snapshot: markedSnapshot(null)});
  assert.deepEqual(values(), both('Unpriced'));
  act(() => h.tree.unmount());
});

test('expanded Solana filters and sorts by reconciled price and hands the untouched holding to Move', () => {
  const item = { ...wallet, valueUsd: '0.62' };
  const h = load({ snapshot: markedSnapshot(), items: [item] }, true);
  const values = () => h.tree.root.findAllByType('RollingNumber' as never)
    .map(n => [n.props.value, n.props.accessibilityLabel]);
  const both = (mark: string) => [[mark, 'USDC ' + mark], [mark, 'USDC ' + mark]];
  assert.deepEqual(values(), both('$125.28'));
  const old = h.button('Move').props.onPress;
  const second = { ...item, mint: 'other', assetKey: 'solana:spl:other', symbol: 'SECOND', valueUsd: '300' };
  const snapshot = markedSnapshot();
  snapshot.apps.spot.valueUsd = 127.28;
  snapshot.apps.spot.summary!.tokenCount = 2;
  snapshot.apps.spot.summary!.tokens.unshift({
    mint: second.mint, symbol: second.symbol, balance: 125.28, priceUsd: 0.016, valueUsd: 2, iconUrl: null,
  });
  h.update({ snapshot, items: [second, item] });
  assert.deepEqual(values().map(v => v[1]), ['USDC $125.28', 'SECOND $2.00', 'USDC $125.28']);
  h.update({ snapshot: markedSnapshot(0) });
  assert.deepEqual(values(), [['$0.00', 'USDC $0.00']]);
  h.press('Show tokens under $1');
  assert.deepEqual(values(), both('$0.00'));
  h.update({ snapshot: markedSnapshot(null) });
  assert.deepEqual(values(), both('Unpriced'));
  h.update({ hidden: true });
  assert.deepEqual(values(), Array(2).fill(['••••', 'Hidden value']));
  h.update({ stale: ['spot'] });
  act(() => { old(); h.button('Move').props.onPress(); });
  assert.equal(h.wallets.length, 0);
  h.update({});
  h.press('Move');
  assert.equal(h.wallets[0], item);
  assert.equal(item.valueUsd, '0.62');
  act(() => h.tree.unmount());
});

test('a grouped token keeps its Wallet mark and raw prefill separate from the whole asset', () => {
  const snapshot = structuredClone(summary);
  snapshot.apps.spot = markedSnapshot().apps.spot;
  const item = { ...wallet, valueUsd: '125.26' };
  const h = load({snapshot, items: [item]});
  h.press('USDC');
  assert.match(h.output(), /445.28 USDC.*\$445.28.*Wallet.*125.28 USDC.*\$125.28/);
  const old = h.button('Move').props.onPress;
  h.update({ items: [{ ...item, valueUsd: '125.24' }] });
  act(() => old());
  assert.equal(h.wallets.length, 0);
  h.update({});
  h.press('Move');
  assert.equal(h.wallets[0], item);
  act(() => h.tree.unmount());
});

test('direct detail keeps matching analytics independent and masking stops private reads', () => {
  const l = load({ snapshot: markedSnapshot(), rows: [] });
  const result = {
    assetKey: wallet.assetKey, averageBuyUsd: '0.95', unrealizedUsd: null,
    gaps: [], asOf: '2026-01-01T00:00:00Z',
  };
  l.analytics.result = result;
  l.press('USDC');
  assert.match(l.output(), /Your balance.*125.28 USDC.*Average buy/);
  assert.ok(l.output().includes(mint));
  assert.doesNotMatch(l.output(), /Unrealized/);
  l.analytics.result = { ...result, averageBuyUsd: null, unrealizedUsd: '-2.5' };
  l.update({});
  assert.match(l.output(), /Unrealized P&L/);
  assert.doesNotMatch(l.output(), /Average buy/);
  l.analytics.result = { ...result, assetKey: 'other' };
  l.update({});
  assert.doesNotMatch(l.output(), /Unrealized|Average buy/);
  l.analytics.result = result;
  l.analytics.paths.length = 0;
  l.update({ hidden: true });
  assert.ok(l.analytics.paths.length && l.analytics.paths.every(path => path === null));
  assert.doesNotMatch(l.output(), /Unrealized|Average buy|History|125\.28/);
  assert.equal(l.tray()?.chart?.address, mint);
  l.update({ snapshot: summary, rows: positions });
  assert.equal(l.tray()?.direct, false);
  assert.ok(l.find('Meteora'));
  assert.doesNotMatch(l.output(), /History/);
  act(() => l.tree.unmount());
});

test('a stale direct detail recovers without reopening, duplicates retire it and tickers cannot enable Send', () => {
  const l = load({ snapshot: markedSnapshot(), rows: [] });
  l.update({ refreshing: ['spot'] });
  l.press('USDC');
  assert.equal(l.tray()?.direct, true);
  assert.match(l.output(), /Refreshing/);
  assert.ok(l.button('Send').props.disabled);
  l.update({ stale: ['spot'] });
  l.press('Retry sources');
  assert.equal(l.retries(), 1);
  l.update({});
  const press = l.button('Send').props.onPress;
  act(() => { press(); press(); });
  assert.deepEqual(l.transfers, ['send']);
  l.press('USDC');
  const prior = l.button('Swap').props.onPress;
  l.update({ items: [wallet, wallet] });
  assert.equal(l.tray(), null);
  const another = 'a'.repeat(32);
  l.update({ items: [{ ...wallet, mint: another, assetKey: 'solana:spl:' + another }] });
  act(() => prior());
  assert.deepEqual(l.swaps, []);
  l.press('USDC');
  assert.ok(!l.find('Send') && l.find('Move') && l.find('Swap'));
  l.press('Swap');
  assert.deepEqual(l.swaps, [another]);
  act(() => l.tree.unmount());
});
