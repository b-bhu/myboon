import { allowsEntry } from '@/lib/app-availability';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import ts from 'typescript';
import { semantic, tokens } from '@/theme';
import * as legacy from './legacyDispatch';
import * as oddsFormat from '../../hooks/oddsFormat';
import * as previewOdds from './previewOdds';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Same VM boundary as ActionTray.test.tsx. Run the actual navigation components
// against inert native hosts, with an Android last-registered-first Back stack.
export function navigationFixture(storage: Parameters<typeof oddsFormat.createOddsFormatStore>[0] = {
  getItem: async () => null,
  setItem: async () => {},
}) {
  const handlers = new Set<() => boolean>();
  const focused: string[] = [];
  const router = {
    canGoBack: () => true,
    back: (): void => {},
    push: (_href: unknown): void => {},
    replace: (_href: unknown): void => {},
    navigate: (_href: unknown): void => {},
  };
  const readyListeners = new Set<() => void>();
  const fixture = {
    wallet: null as string | null,
    screenFocused: true,
    navigationReady: true,
    router,
    focused,
    setNavigationReady(ready: boolean) {
      fixture.navigationReady = ready;
      if (ready) readyListeners.forEach(listener => listener());
    },
    hardwareBack: () => [...handlers].reverse().some(callback => callback()),
    load,
  };
  const navigationRef = {
    isReady: () => fixture.navigationReady,
    addListener: (event: string, callback: () => void) => {
      if (event !== 'ready') return () => {};
      readyListeners.add(callback);
      return () => { readyListeners.delete(callback); };
    },
  };
  const modules: Record<string, unknown> = {
    '@/lib/app-availability': { allowsEntry },
    './UpdatesInbox': { UpdatesButton: 'UpdatesButton', UpdatesInbox: 'UpdatesInbox' },
    './operationRecovery': {
      matchesOwner(client: { account: { wallet: string; signer: string } }, owner: { wallet: string; signer: string }) {
        try {
          return client.account.wallet.toLowerCase() === owner.wallet.toLowerCase() &&
            client.account.signer.toLowerCase() === owner.signer.toLowerCase();
        } catch { return false; }
      },
    },
    './HistoryReceipt': { HistoryReceipt: 'HistoryReceipt' },
    './useUpdatesDigest': {
      useNativeUpdates(owner: string | null, _nodes: Map<string, unknown>, manageAlerts: () => void) {
        const manage = React.useRef(manageAlerts);
        manage.current = manageAlerts;
        return React.useMemo(() => ({
          accountKey: JSON.stringify([owner?.toLowerCase() ?? null, 'watching']),
          phase: owner ? 'empty' : 'signedOut', rows: [], unread: 0, sinceVisit: 0,
          filter: 'All', prefs: { results: true, closing: true, moves: true, threshold: 5 },
          failedSources: [], missing: null, receipt: undefined,
          select() {}, markRead() {}, visit() {}, configure() {}, open() {}, retry() {},
          back: () => false, manageAlerts: () => manage.current(),
        }), [owner]);
      },
    },
    react: React,
    './legacyDispatch': legacy,
    './previewOdds': previewOdds,
    './oddsFormat': oddsFormat,
    '@react-native-async-storage/async-storage': storage,
    './SellReviewSheet': { SellReviewSheet: 'SellReviewSheet' },
    '../ClaimSheet': { ClaimSheet: 'ClaimSheet' },
    './position/OwnedPicks': { OwnedPicks: () => null },
    '@/components/ui/AmountInput': { AmountInput: 'AmountInput' },
    './usePolymarketUserStream': { usePolymarketUserStream() {} },
    './fundingReturn': { beginFunding: () => ({ cancel() {}, credited: () => true }) },
    './MatchBrowser': { MatchBrowser: 'MatchBrowser' },
    './OrderManager': { OrderManager: 'OrderManager', OrderLink: 'OrderLink', MarketOrders: () => null },
    '../OrderManager': { OrderManager: 'OrderManager', OrderLink: 'OrderLink' },
    './WatchSave': { WatchSaveScope: ({ children }: { children: React.ReactNode }) => children, SaveButton: () => null },
    './Watchlist': { Watchlist: () => null },
    './AccessDraftSheet': {
      AccessDraftScope: ({ owner, children }: { owner?: string; children: React.ReactNode }) =>
        React.createElement(React.Fragment, { key: owner }, children),
      useAccessDraft: () => null,
    },
    './TradingConfirmation': { operationsEnabled: () => false },
    './OrderReceiptSheet': { OrderReceiptScope: React.Fragment, useOrderReceipt: () => null, OrderReceipts: 'OrderReceipts' },
    './MarketRules': {
      useRuleEvidence: (rules: { final: boolean }) => ({
        rules, status: rules.final ? 'Resolved' : 'Open', read: 'ready', allow: () => !rules.final,
      }),
      MarketRules: ({ evidence }: { evidence: { rules: { terms?: string } } }) =>
        React.createElement('Text', null, evidence.rules.terms),
      TicketRules: 'TicketRules',
    },
    './FixedRoundDetail': { FixedRoundDetail: 'FixedRoundDetail' },
    '@/features/polymarket/AccessDraftSheet': { useAccessDraft: () => null },
    'react-native': {
      FlatList: ({ data, renderItem, ListHeaderComponent, ListFooterComponent }: {
        data: unknown[]; renderItem: (input: { item: unknown }) => React.ReactNode;
        ListHeaderComponent?: React.ReactNode; ListFooterComponent?: React.ReactNode;
      }) => React.createElement(React.Fragment, null, ListHeaderComponent, data.map(item => renderItem({ item })), ListFooterComponent),
      ActivityIndicator: 'ActivityIndicator', Image: 'Image', Pressable: 'Pressable',
      TextInput: 'TextInput',
      RefreshControl: 'RefreshControl', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
      Platform: { OS: 'android' },
      KeyboardAvoidingView: 'KeyboardAvoidingView', Modal: 'Modal',
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 1.3 }),
      AccessibilityInfo: { setAccessibilityFocus: (label: string) => focused.push(label) },
      findNodeHandle: (node?: { label: string }) => node?.label,
      BackHandler: {
        addEventListener: (_event: string, callback: () => boolean) => {
          handlers.add(callback);
          return { remove: () => { handlers.delete(callback); } };
        },
      },
      Animated: {
        Value: class { stopAnimation() {} },
        timing: () => ({ start() {}, stop() {} }),
        View: 'AnimatedView',
      },
      Keyboard: { isVisible: () => false, dismiss: () => {}, addListener: () => ({ remove() {} }) },
      PanResponder: { create: () => ({ panHandlers: {} }) },
    },
    'react-native-reanimated': { useReducedMotion: () => true },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 15, bottom: 12 }) },
    'react-native-svg': { __esModule: true, default: 'Svg', Line: 'Line', Path: 'Path' },
    'expo-router': {
      useLocalSearchParams: () => ({}),
      useRouter: () => router,
      useNavigationContainerRef: () => navigationRef,
      useFocusEffect: (effect: React.EffectCallback) => {
        const active = fixture.screenFocused;
        React.useEffect(() => { if (active) return effect(); }, [effect, active]);
      },
    },
    'expo-image': { Image: 'Image' },
    '@expo/vector-icons/MaterialIcons': 'Icon',
    '@/theme': { tokens, semantic },
    '../assets/branding/myboon-wordmark-header.png': 1,
    '@/features/chain/chain.contract': { POLYMARKET_REQUIREMENT: {} },
    '@/features/chain/useChainSigner': {
      useChainSigner: () => ({
        privyOwner: fixture.wallet,
        signer: fixture.wallet ? { descriptor: { address: fixture.wallet } } : null,
      }),
    },
  };

  function load(file: string, overrides: Record<string, unknown> = {}, clock: Record<string, unknown> = {}) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    const code = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React, esModuleInterop: true,
      },
    }).outputText;
    const exports: Record<string, any> = {};
    runInNewContext(code, {
      exports, React, AbortController, setTimeout, clearTimeout, setInterval, clearInterval, ...clock,
      requestAnimationFrame: (cb: () => void) => { cb(); return 1; },
      cancelAnimationFrame: () => {},
      require(name: string) {
        if (name in overrides) return overrides[name];
        if (name in modules) return modules[name];
        throw new Error('Unexpected dependency in ' + file + ': ' + name);
      },
    }, { filename: file });
    return exports;
  }

  modules['@/components/AppTopBar'] = load('../../components/AppTopBar.tsx');
  const odds = load('../../hooks/useOddsFormat.ts');
  modules['@/hooks/useOddsFormat'] = odds;
  return Object.assign(fixture, { odds });
}
