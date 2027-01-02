import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import ts from 'typescript';
import type { OpenOrder, PortfolioPosition, PortfolioData } from '@/features/polymarket/polymarket.api';

const require = createRequire(import.meta.url);
type Props = Record<string, unknown>;
type Component = React.ComponentType<Props>;

// The same waiting order as PolymarketOrdersTab.test.ts. Forty shares at 38 cents.
const waiting: OpenOrder = {
  id: 'order-1', status: 'waiting', market: 'Buy Yes · Fed cuts in Dec', asset_id: '0xasset',
  side: 'BUY', original_size: '40', size_matched: '0', price: '0.38', outcome: 'Yes',
  created_at: 1_700_000_000, order_type: 'LIMIT',
};

// Mount the shell, venue, tab builders and accessible tab controls together.
// Stub account reads, native hosts and all operations that require a wallet.
export function polymarketView(
  realPositions = false, realCards = false, preview = false,
  ProfileOperations: unknown = () => null, useSettings?: () => unknown,
) {
  const bars: string[] = [];
  const bodies: string[] = [];
  const markets: string[] = [];
  const intervals = new Map<number, () => void>();
  const operations: string[] = [];
  const animations: (() => void)[] = [];
  const data = {
    bids: [{ price: 0.4, size: 4 }], loadingBid: false,
    collect: async () => ({ ok: true }),
    client: { account: { wallet: 'deposit' } },
    readPositions: async (): Promise<PortfolioData> => { throw new Error('No fixture'); },
    readCash: async (): Promise<{balance: number} | null> => ({ balance: 3 }),
    readOrders: undefined as (() => Promise<OpenOrder[]>) | undefined,
    emit: (_event: unknown) => {},
    ordersFailed: false,
    quoted: [] as string[],
    account: 'ready', orders: [waiting], loading: false, error: null as string | null, reads: 0,
    deposit: 'deposit', settings: false, refreshing: false,
  };
  const forbidden = () => assert.fail('No wallet operation is authorized by navigation');
  const empty = () => ({});
  const mocks: Props = {
    react: React,
    'react-native': {
      useWindowDimensions: () => ({ width: 360, fontScale: 1 }), Modal: 'Modal',
      Text: 'Text', View: 'View', Pressable: 'Pressable', ScrollView: 'ScrollView',
      RefreshControl: 'RefreshControl', ActivityIndicator: 'Spinner', StyleSheet: { create: (v: unknown) => v },
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    'expo-router': { useFocusEffect() {}, useRouter: () => ({ push: (href: string) => markets.push(href) }) },
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
    '@/components/AppTopBar': { AppTopBarIconButton: 'Gear' },
    '@/components/ui/ActionTray': {
      ActionTray: (props: Props) => props.visible && React.createElement('Tray', props, props.children as React.ReactNode),
    },
    '@/features/polymarket/navigationSession': { isPolymarketPreviewEnabled: () => preview },
    '@/features/polymarket/TradingConfirmation': { operationsEnabled: () => false, ProfileOperations },
    '@/features/polymarket/position/positionLink': require('../../polymarket/position/positionLink'),
    '@/theme': { semantic: { background: {}, text: {}, border: {}, sentiment: {} }, tokens: { colors: {} } },
    '@/features/swap/swap.theme': { swapTheme: {} },
    '@/features/perps/profile/launcher': { focusOrigin() {} },
    '@/features/wallet/useWalletSummary': { useWalletSummary: empty },
    '@/features/portfolio/polymarket/polymarket.portfolio.styles': { styles: {} },
    '@/features/polymarket/polymarket.navigation': { getPolymarketMarketHref: (slug: string) => slug },
    '@/features/polymarket/positionSellQuotes': { usePositionSellQuotes: empty },
    '@/features/polymarket/polymarketActivityState': { buildPolymarketActivityItems: () => [] },
    '@/hooks/useOddsFormat': { useOddsFormat: empty },
    '@/hooks/usePrivyWallet': { usePrivyWallet: () => ({ disconnect: forbidden }) },
    '@/hooks/useWallet': { useWallet: () => ({ address: 'solana', signMessage: forbidden, signTransaction: forbidden }) },
    '@/hooks/usePolymarketWallet': {
      usePolymarketWallet: () => ({
        signer: { descriptor: { address: 'owner' } }, isReady: data.account === 'ready',
        polygonAddress: 'owner', tradingAddress: data.deposit, client: realPositions ? data.client : { account: { wallet: data.deposit, signer: 'owner' } },
        canSignLocally: true, disable: forbidden, enable: forbidden,
      }),
    },
    '@/features/portfolio/polymarket/usePolymarketAccountSetup': {
      usePolymarketAccountSetup: () => ({
        accountState: data.account, connectSheet: {},
        handleConnectPolymarketAccount: () => operations.push('connect'),
        handleReconnect: () => operations.push('reconnect'),
      }),
    },
    '@/features/portfolio/polymarket/usePolymarketPortfolioData': {
      usePolymarketPortfolioData: () => ({
        positionsFresh: !data.error, portfolioLoading: data.loading, cashBalance: 100, openOrders: data.orders,
        activityFreshness: { loading: data.refreshing, stale: !!data.error || data.refreshing, error: data.error },
        loadPortfolio: async () => { data.reads++; },
        portfolio: {
          address: data.deposit, positions: [], redeemablePositions: [], closedPositions: [],
          summary: { readyToCollect: 0, totalPositionCount: 0 }, activity: [
            { title: 'Fed cuts', outcome: 'Yes', slug: 'fed', timestamp: 1700000000, type: 'trade', side: 'buy', usdcSize: 1 },
          ],
        },
      }),
    },
    '@/features/polymarket/OrderManager': { OrderManager: 'OrderManager', useOrderLabels: () => undefined },
    '@/features/polymarket/HistoryFeed': { HistoryFeed: 'HistoryFeed' },
    '@/features/polymarket/ClaimSheet': { ClaimSheet: 'ClaimSheet', PendingClaims: 'PendingClaims' },
    '@/features/polymarket/OperationConfirm': { useOperations: () => ({ rows: [] }) },
    '@/features/polymarket/claimRecovery': { collectionOverlap: () => false },
    '@/features/portfolio/polymarket/usePolymarketCashOut': {
      usePolymarketCashOut: () => ({
        cashOutPosition: null, handleCancel: forbidden, handleCashOut: forbidden, collect: forbidden,
      }),
    },
    '@/features/portfolio/polymarket/usePolymarketSettings': {
      usePolymarketSettings: useSettings ?? (() => ({
        open: data.settings, openSettings: () => { data.settings = true; }, closeSettings: () => { data.settings = false; },
      })),
    },
    '@/features/portfolio/polymarket/PolymarketSettingsSheet': { PolymarketSettingsSheet: 'Settings' },
    '@/features/polymarket/components/CashOutConfirmModal': { CashOutConfirmModal: 'CashOut' },
    '@/components/polymarket/WithdrawModal': { WithdrawModal: 'Withdraw' },
    '@/features/wallet/components/ConnectionSheet': { ConnectionSheet: 'Connect' },
    './PolymarketAppTop': { PolymarketAppTop: 'Top' },
    './OutcomeCards': { OutcomeCards: 'Compact' },
    './PacificaExit': { usePacificaExitRequest: empty },
    './usePhoenixCancel': { usePhoenixCancel: () => ({ cancel: forbidden }) },
    './usePhoenixOrders': { usePhoenixOrders: empty },
    './usePerpPositions': { usePerpPositions: empty },
    './useMeteoraPositions': { useMeteoraPositions: empty },
  };
  function compile(path: string) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const exports = {} as Record<string, Component>;
    const output = ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
    } }).outputText;
    runInNewContext(output, {
      React, exports, requestAnimationFrame: (f: () => void) => f(), cancelAnimationFrame() {},
      require: (id: string) => id in mocks ? mocks[id] : id.startsWith('./') && !['./app-stale', './tab-body-dim', './perp-refresh'].includes(id)
        ? {} : require(id),
    }, { filename: path });
    return exports;
  }
  const tabs = compile('../../portfolio/VenuePortfolioScreen.tsx');
  mocks['@/features/portfolio/VenuePortfolioScreen'] = {
    PortfolioTabBar(props: Props) {
      bars.push(String(props.activeTab));
      return React.createElement(tabs.PortfolioTabBar, props);
    },
    PortfolioTabBody(props: Props) {
      bodies.push(String(props.tabKey));
      return React.createElement(tabs.PortfolioTabBody, props);
    },
  };
  if (realPositions) {
    mocks['@/features/polymarket/polymarket.api'] = {
      fetchPortfolio: () => data.readPositions(),
      fetchOpenOrders: async () => {
        if (data.ordersFailed) throw new Error('Orders unavailable');
        return data.readOrders ? data.readOrders() : data.orders;
      },
      fetchClobBalance: () => data.readCash(),
      redeemPosition: async () => { operations.push('collect'); return data.collect(); },
      placeBet: async () => { operations.push('sell'); return { success: true }; },
    };
    mocks['@/features/polymarket/redeemErrors'] = { logRedeemError() {}, formatRedeemError: () => 'Could not collect' };
    const sell = compile('../../polymarket/positionSellQuotes.ts') as unknown as typeof import('../../polymarket/positionSellQuotes');
    mocks['@/features/polymarket/positionSellQuotes'] = {
      ...sell,
      usePositionSellQuotes(rows: PortfolioPosition[]) {
        data.quoted = rows.map(row => row.asset);
        const book = { bids: data.bids, asks: [], minOrderSize: null, lastPrice: null, spread: null };
        const quotes = Object.fromEntries(rows.map(row => [
          [row.conditionId, row.outcomeIndex, row.asset].join(':'),
          sell.buildPositionSellQuote(row, book, row.size, data.loadingBid),
        ]));
        const booksByAsset = Object.fromEntries(rows.map(row => [row.asset, { book, loading: data.loadingBid }]));
        return { quotes, booksByAsset };
      },
    };
    Object.assign(mocks['react-native'] as Props, {
      PanResponder: { create: (panHandlers: object) => ({ panHandlers }) },
      Animated: {
        View: 'AnimatedView', Value: class { setValue() {} stopAnimation() {} }, add: () => 0,
        timing: () => ({ start: (done: (state: { finished: boolean }) => void) =>
          animations.push(() => done({ finished: true })) }),
      },
    });
    mocks['expo-haptics'] = { ImpactFeedbackStyle: {}, impactAsync: async () => {} };
    mocks['@/theme/tokens'] = { tokens: { colors: {} } };
    mocks['@/features/markets/action/SwipeToConfirm'] = compile('../../markets/action/SwipeToConfirm.tsx');
    mocks['@/features/polymarket/components/CashOutConfirmModal'] = compile('../../polymarket/components/CashOutConfirmModal.tsx');
    mocks['@/hooks/useFocusedAppStateInterval'] = {
      useFocusedAppStateInterval: (cb: () => void, ms: number) => intervals.set(ms, cb),
    };
    mocks['@/features/polymarket/usePolymarketUserStream'] = {
      ...require('../../polymarket/usePolymarketUserStream'),
      usePolymarketUserStream: (_client: unknown, event: (payload: unknown) => void) => { data.emit = event; },
    };
    mocks['@/features/polymarket/portfolio/profile-store'] = compile('../../polymarket/portfolio/profile-store.ts');
    for (const hook of ['usePolymarketPortfolioData', 'usePolymarketCashOut']) {
      mocks['@/features/portfolio/polymarket/' + hook] = compile('../../portfolio/polymarket/' + hook + '.ts');
    }
  }
  if (realPositions || realCards) {
    mocks['@/components/ui/RangeIndicator'] = { default: 'Range' };
    mocks['./holding-bars'] = require('./holding-bars');
    mocks['./HoldingCards'] = compile('./HoldingCards.tsx');
    mocks['./OutcomeCards'] = compile('./OutcomeCards.tsx');
  }
  if (preview) {
    mocks['./polymarket-top'] = require('./polymarket-top');
    mocks['./PolymarketAppTop'] = compile('./PolymarketAppTop.tsx');
  }
  const venue = compile('./PolymarketAppView.tsx');
  mocks['./PolymarketAppView'] = venue;
  const { CashOutConfirmModal } = mocks['@/features/polymarket/components/CashOutConfirmModal'] as Record<string, Component>;
  return { CashOutConfirmModal, animations, AppView: compile('./AppView.tsx').AppView, PolymarketAppView: venue.PolymarketAppView, data, bars, bodies, markets, intervals, operations };
}
