import { memo, useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import {
  BackHandler,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  runOnJS,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import type { Chain } from '@/features/chain/chain.contract';
import { openAppSelect } from '@/features/home/open-app-param';
import { swapTheme as color } from '@/features/swap/swap.theme';
import { WalletModeSwitch } from '@/features/wallet/components/WalletModeSwitch';
import {
  WALLET_ACTION_BODY_HEIGHT,
  type WalletActionMode,
} from '@/features/wallet/wallet-mode';
import { WalletActionPanel, type SwapPrefill } from '@/features/wallet/WalletActionPanel';
import { useWalletKeyboardLift } from '@/features/wallet/useWalletKeyboardLift';
import { AppView } from '@/features/wallet/app-view/AppView';
import {
  initialWalletAppView,
  walletAppViewReducer,
} from '@/features/wallet/app-view.state';
import { ReceivePanel } from '@/features/wallet/components/ReceivePanel';
import { WalletNotConnectedPanel } from '@/features/wallet/components/WalletNotConnectedPanel';
import { SendPanel } from '@/features/wallet/components/SendPanel';
import { MovePanel } from '@/features/wallet/components/MovePanel';
import type { MovePrefill } from '@/features/wallet/move-prefill';
import { PortfolioSection } from '@/features/wallet/components/PortfolioSection';
import { ChainRow } from '@/features/wallet/components/ChainRow';
import { LegalLinks } from '@/features/wallet/components/LegalLinks';
import type { UseWalletSummaryResult } from '@/features/wallet/useWalletSummary';
import {
  type WalletProtocolId,
  type WalletSourcesState,
  type WalletTotals,
} from '@/features/wallet/wallet.types';

const PANEL_CORNER_RADIUS = 16;

const MemoActionPanel = memo(WalletActionPanel);
const MemoModeSwitch = memo(WalletModeSwitch);

function rememberHeight(current: number, next: number): number {
  return current === next ? current : next;
}

const AccountBody = memo(function AccountBody({
  dormantNotices,
  showSolana,
  onConnect,
  chains,
  chainAddress,
  chainBalance,
  onDisconnectChain,
}: {
  dormantNotices?: ReactNode;
  showSolana: boolean;
  onConnect: () => void;
  chains: readonly Chain[];
  chainAddress: (chain: Chain) => string | null;
  chainBalance: (chain: Chain) => number | null;
  onDisconnectChain: (chain: Chain) => void;
}) {
  return (
    <>
      {dormantNotices}
      {showSolana ? null : (
        <View style={styles.disconnected}>
          <Text style={styles.accountTitle}>Connect a Solana wallet</Text>
          <Text style={styles.description}>
            Connect to see Spot, Perps and Meteora accounts.
          </Text>
          <Pressable
            onPress={onConnect}
            accessibilityRole="button"
            accessibilityLabel="Connect Solana wallet"
            style={styles.connect}
          >
            <Text style={styles.connectLabel}>Connect wallet</Text>
          </Pressable>
        </View>
      )}
      {/* EVM funds remain explicitly separate from the Solana portfolio. */}
      {chains.map((chain) => {
        const address = chainAddress(chain);
        return address ? (
          <ChainRow
            key={chain}
            chain={chain}
            address={address}
            balanceUsd={chainBalance(chain)}
            onDisconnect={onDisconnectChain}
          />
        ) : null;
      })}
      <LegalLinks />
    </>
  );
});

export function HomeWalletOverview({
  active,
  surfaceVersion,
  chains,
  chainAddress,
  chainBalance,
  summaryEvm,
  walletSummary,
  solanaConnected,
  onDisconnectChain,
  walletRefreshing,
  onWalletRefresh,
  onConnect,
  dormantNotices,
  prefillMint,
  onPrefillHandled,
  openApp,
  onOpenAppHandled,
}: {
  active: boolean;
  surfaceVersion: number;
  chains: readonly Chain[];
  chainAddress: (chain: Chain) => string | null;
  chainBalance: (chain: Chain) => number | null;
  /** Summary calls' `evm`: the Polymarket deposit wallet, null until resolved (#1005). */
  summaryEvm: string | null;
  /** The one `useWalletSummary` result (#1013): Home owns the summary call;
   *  forwarded to PortfolioSection as `summaryState`, so pull-to-refresh and
   *  any Retry (either view, any row) refetch both from the same state. */
  walletSummary: UseWalletSummaryResult;
  solanaConnected: boolean;
  onDisconnectChain: (chain: Chain) => void;
  walletTotals: WalletTotals;
  walletSources: WalletSourcesState;
  walletRefreshing: boolean;
  onWalletRefresh: () => void;
  onRetrySource: (id: WalletProtocolId) => void;
  onConnect: () => void;
  dormantNotices?: React.ReactNode;
  /** #807: `prefillMint` route param from the Spot row's Swap button; opens Swap with it. */
  prefillMint?: string;
  onPrefillHandled?: () => void;
  /** #866: `openApp` route param from a market screen's strip; opens that app's view once. */
  openApp?: string;
  onOpenAppHandled?: () => void;
}) {
  // Ordinary Wallet entry is holdings only. A mode becomes active only from
  // an explicit control or navigation hand-off.
  const [mode, setModeState] = useState<WalletActionMode | null>(null);
  // #906: a Spot token the Swap mode opens with as its pay card. Any mode
  // switch clears it, so a later Swap starts empty.
  const [swapPrefill, setSwapPrefill] = useState<SwapPrefill | null>(null);
  // #1065: the Polymarket app view's strip hands Move a one-time prefill
  // (`{ to: 'polymarket' }` for Deposit, `{ from: 'polymarket' }` for
  // Withdraw). MovePanel reads it at mount; any mode switch clears it, so
  // leaving Move and coming back opens Move without it.
  const [movePrefill, setMovePrefill] = useState<MovePrefill | null>(null);
  // Review fix (#1065): MovePanel reads `prefill` only at mount, but the panel
  // stays mounted — merely style-hidden — under the App view overlay. The
  // hand-off counter rides in as MovePanel's `key`, so every not-busy tap from
  // the App view remounts the panel onto the fresh prefill; a running move
  // bumps nothing and the mounted run is left untouched.
  const [moveHandoff, setMoveHandoff] = useState(0);
  const [tradeBusy, setTradeBusy] = useState(false);
  const handledPrefillMint = useRef<string | null>(null);
  const handledOpenApp = useRef<string | null>(null);
  const setMode = useCallback((next: WalletActionMode) => {
    setSwapPrefill(null);
    setMovePrefill(null);
    setModeState((current) => current === next ? null : next);
  }, []);
  // Called by the Spot token row's Swap action (#844). #1065: it also clears
  // any Move prefill — leaving Move through the Spot hand-off ends it.
  const setSwapFromSpot = useCallback((mint: string) => {
    setSwapPrefill({ mint, source: 'spot' });
    setMovePrefill(null);
    setModeState('swap');
  }, []);
  useEffect(() => {
    if (!prefillMint) {
      handledPrefillMint.current = null;
      return;
    }
    if (handledPrefillMint.current === prefillMint) return;
    handledPrefillMint.current = prefillMint;
    if (!tradeBusy) setSwapFromSpot(prefillMint);
    onPrefillHandled?.();
  }, [prefillMint, setSwapFromSpot, onPrefillHandled, tradeBusy]);
  // The app view state (#771): no app is open until something dispatches
  // `select`, so the shell below never shows on screen for now.
  const [appView, appViewDispatch] = useReducer(walletAppViewReducer, initialWalletAppView);
  const [upperHeight, setUpperHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [panelCovered, setPanelCovered] = useState(false);
  const coveredRef = useRef(false);
  // #843: pull-to-refresh stays mounted only while the panel is expanded and
  // its list is at the top; the collapsed rest point never mounts the control,
  // so a pull there cannot start a refresh and the drag between the two end
  // states is never competing with the native control.
  const [refreshAllowed, setRefreshAllowed] = useState(false);
  const refreshAllowedRef = useRef(false);
  const scrollY = useSharedValue(0);
  const accountScrollRef = useRef<Animated.ScrollView>(null);
  const wasActive = useRef(active);
  const previousSurfaceVersion = useRef(surfaceVersion);
  const { width } = useWindowDimensions();
  // #805: the amount keyboard's live height lifts the action panel exactly far
  // enough for the slider row to stay above the keyboard. The panel block is
  // translated on the UI thread; the frame size never changes.
  const {
    keyboardLiftStyle,
    sliderRowRef,
    onSliderRowLayout,
    amountFieldRef,
  } = useWalletKeyboardLift();
  // The action body is one fixed frame in every mode and state (430px at
  // 390x844, issue #715); every mode's body is built to fit it (issue #803),
  // so the frame never scrolls its content — the ScrollView here stays only
  // as the amount field's keyboard container.

  const handlePanelCoveredChange = useCallback((covered: boolean) => {
    // The UI-thread reaction calls back only when the composer boundary changes.
    if (covered !== coveredRef.current) {
      coveredRef.current = covered;
      setPanelCovered(covered);
    }
  }, []);

  // The sheet's one lowering step (#1139): scroll to rest and drop the covered
  // state. It ran on surface change (#843, #771) and now also runs on the
  // Swap/Move hand-offs, so the form they prefill is fully visible on arrival.
  // The single lowering mechanism — never a second one.
  const lowerPanel = useCallback(() => {
    scrollY.value = 0;
    accountScrollRef.current?.scrollTo({ y: 0, animated: false });
    coveredRef.current = false;
    setPanelCovered(false);
  }, [scrollY]);

  useEffect(() => {
    if (!active || !wasActive.current || previousSurfaceVersion.current !== surfaceVersion) {
      lowerPanel();
    }
    wasActive.current = active;
    previousSurfaceVersion.current = surfaceVersion;
  }, [active, surfaceVersion, lowerPanel]);

  // "Wallet change resets it" (#771): the app view belongs to the wallet it
  // was opened from, and the Wallet's two embedded wallets are the two
  // chain addresses this surface already shows. The reducer bails out while
  // the id is unchanged, so repeated syncs never loop or reset.
  const walletId = `${chainAddress('solana') ?? ''}|${chainAddress('evm') ?? ''}`;
  const previousWalletId = useRef(walletId);
  useEffect(() => {
    appViewDispatch({ type: 'wallet-change', walletId });
    if (previousWalletId.current !== walletId) {
      previousWalletId.current = walletId;
      setModeState(null);
      setSwapPrefill(null);
      setMovePrefill(null);
    }
  }, [walletId]);

  // #866: a market screen's strip comes back to Home with `openApp`; the
  // Wallet opens that app's view once and Home clears the param, so going
  // back does not reopen it. Same shape as `prefillMint` above.
  useEffect(() => {
    if (!openApp) {
      handledOpenApp.current = null;
      return;
    }
    if (handledOpenApp.current === openApp) return;
    handledOpenApp.current = openApp;
    if (openApp === 'swap') {
      appViewDispatch({ type: 'back' });
      if (!tradeBusy) {
        setSwapPrefill(null);
        setMovePrefill(null);
        setModeState('swap');
      }
      lowerPanel();
      onOpenAppHandled?.();
      return;
    }
    const action = openAppSelect(openApp);
    if (!action) return;
    if (tradeBusy) {
      onOpenAppHandled?.();
      return;
    }
    appViewDispatch(action);
    onOpenAppHandled?.();
  }, [openApp, appViewDispatch, onOpenAppHandled, lowerPanel, tradeBusy, setMode]);

  // #1139: with an app view open and the Wallet the active destination,
  // Android Back closes the app view and nothing else. Nothing is subscribed
  // without an app view, so Back behaves as before (leaves the Wallet).
  // Subscribed only while the view is open, so RN's LIFO back chain reaches
  // this handler before the navigator's pop. A sheet or modal above the view
  // (TP/SL, Manage, cash-out) is an RN Modal: its dialog takes Back first, as
  // today, and this handler never sees that press.
  useEffect(() => {
    if (Platform.OS !== 'android' || !active || (!appView.selectedApp && mode === null)) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (appView.selectedApp) appViewDispatch({ type: 'back' });
      else if (!tradeBusy) setModeState(null);
      return true;
    });
    return () => subscription.remove();
  }, [active, appView.selectedApp, mode, tradeBusy]);

  // #1065: the Polymarket app view's strip (via AppView's onOpenMove) opens
  // Move with the prefill and the view closes alongside (the inline handler
  // dispatches `back`). While a move runs, the Move body already is that run
  // (#1063): the tap still closes the view onto it, and the prefill is
  // ignored rather than overriding the run's picks. #1139: either hand-off
  // also lowers the Portfolio sheet in the same step, so the prefilled form
  // is fully visible instead of staying under the raised sheet.
  const openMoveWithPrefill = useCallback((pre: MovePrefill) => {
    if (!tradeBusy) {
      setMovePrefill(pre);
      // Remount the (already-mounted, style-hidden) MovePanel so the
      // mount-time prefill is actually consumed on this hand-off.
      setMoveHandoff((n) => n + 1);
    }
    setModeState('move');
  }, [tradeBusy]);

  const panelRest = Math.max(0, upperHeight - color.panelOverlap);
  // Drag used to animate `top`, which resized this scroller on every frame and
  // made the sheet jump. translateY stays on the UI thread and the height stays put.
  const panelStyle = useAnimatedStyle(() => {
    const rest = Math.max(panelRest, 0);
    const progress = Math.min(1, Math.max(0, scrollY.value / Math.max(rest, 1)));
    return {
      transform: [{ translateY: -rest * progress }],
      // Mock (wallet.html .psheet): a 16px corner. A width-based radius grew
      // past the header's 14px inset and clipped the "P" of "Portfolio".
      borderTopLeftRadius: PANEL_CORNER_RADIUS * (1 - progress),
      borderTopRightRadius: PANEL_CORNER_RADIUS * (1 - progress),
    };
  }, [panelRest]);

  // Account content travels with the rising panel before scrolling normally.
  const panelLiftStyle = useAnimatedStyle(() => {
    // Keep the old interpolation's one-pixel range when panelRest is zero.
    // This matters during the first layout pass and compact keyboard layouts.
    const progress = Math.min(1, Math.max(0, scrollY.value / Math.max(panelRest, 1)));
    return {
      transform: [{
        translateY: panelRest * progress,
      }],
    };
  }, [panelRest]);

  useAnimatedReaction(
    () => panelRest > 0 && scrollY.value >= panelRest - 2,
    (covered, previous) => {
      // Android can stop within a fractional pixel of the animated scroll boundary.
      if (covered !== previous) {
        runOnJS(handlePanelCoveredChange)(covered);
      }
    },
    [panelRest],
  );

  const onAccountScroll = useAnimatedScrollHandler({
    // The scroll listener runs on the UI thread: useAnimatedScrollHandler is a
    // worklet, so a panel drag registers no per-frame JS callback (#843).
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
    },
  });

  const handleRefreshGateChange = useCallback((allowed: boolean) => {
    // The UI-thread reaction calls back only when the gate boundary changes.
    if (allowed !== refreshAllowedRef.current) {
      refreshAllowedRef.current = allowed;
      setRefreshAllowed(allowed);
    }
  }, []);

  useAnimatedReaction(
    () => {
      // The gate is the scope's condition pair (#843): the panel is expanded
      // (scrollY has reached the lift boundary, like the covered reaction
      // above) and the list is at the top (it has not scrolled past the lift
      // range). Anywhere else — collapsed rest, mid-drag, scrolled content —
      // the control is unmounted and a pull-down starts nothing.
      // Android can stop within a fractional pixel of the animated scroll boundary.
      const expanded = panelRest > 0 && scrollY.value >= panelRest - 2;
      const atTop = scrollY.value <= panelRest + 2;
      return expanded && atTop;
    },
    (allowed, previous) => {
      if (allowed !== previous) {
        runOnJS(handleRefreshGateChange)(allowed);
      }
    },
    [panelRest],
  );
  const actionActive = active && !panelCovered;
  const showSolana = solanaConnected && chains.includes('solana');

  return (
    <View
      style={styles.wallet}
      onLayout={(event) => {
        const height = event.nativeEvent.layout.height;
        setViewportHeight((current) => rememberHeight(current, height));
      }}
    >
      <View
        collapsable={false}
        style={[styles.upper, panelCovered && { height: upperHeight }]}
        onLayout={(event) => {
          const height = event.nativeEvent.layout.height;
          setUpperHeight((current) => rememberHeight(current, height));
        }}
        pointerEvents={panelCovered ? 'none' : 'auto'}
        accessibilityElementsHidden={panelCovered}
        importantForAccessibility={panelCovered ? 'no-hide-descendants' : 'auto'}
      >
        <MemoModeSwitch mode={mode} locked={tradeBusy} onSelect={setMode} />
        {/* The lift wrapper carries the mode switch and the action body
            together, so the raised panel never slides under the switch. */}
        <Animated.View style={keyboardLiftStyle}>
        {mode !== null ? <View style={styles.actionBody}>
          <ScrollView
            accessibilityElementsHidden={panelCovered}
            importantForAccessibility={panelCovered ? 'no-hide-descendants' : 'auto'}
            style={[styles.actionBodyScroll, panelCovered && { display: 'none' }]}
            scrollEnabled={false}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            showsVerticalScrollIndicator={false}
          >
            {/* Receive (#719) renders its QR card in the same fixed frame;
                anything signed stays on the swap composer. */}
            {mode === null ? null : !solanaConnected && chains.length === 0 ? (
              <WalletNotConnectedPanel onConnect={onConnect} />
            ) : mode === 'send' ? (
              <SendPanel solanaAddress={chainAddress('solana')} evmAddress={summaryEvm} onBusyChange={setTradeBusy} />
            ) : mode === 'receive' ? (
              <ReceivePanel
                solanaAddress={chainAddress('solana')}
                evmAddress={chainAddress('evm')}
                chains={chains}
              />
            ) : mode === 'move' ? (
              // Move (#1049): the two-column From/To body; the keyboard lift
              // refs ride in exactly as Swap's composer takes them (#805), and
              // #1050 wires the move start. #1063: a running move locks the
              // mode switch, the same seam Swap's onBusyChange takes. #1065:
              // the prefill rides in at mount and is used once (setMode
              // clears it on any mode switch). Review fix #1065: the
              // hand-off counter is the key, so an App-view tap onto an
              // already-mounted, idle Move tab remounts it and consumes
              // that tap's prefill; a busy run keeps its mounted panel.
              <MovePanel
                key={moveHandoff}
                solanaAddress={chainAddress('solana')}
                evmAddress={summaryEvm}
                onConnect={onConnect}
                onBusyChange={setTradeBusy}
                prefill={movePrefill ?? undefined}
                sliderRowRef={sliderRowRef}
                onSliderRowLayout={onSliderRowLayout}
                amountFieldRef={amountFieldRef}
              />
            ) : (
              <MemoActionPanel
                active={actionActive}
                controllerActive={active}
                surfaceKey={`${surfaceVersion}`}
                onBusyChange={setTradeBusy}
                swapPrefill={swapPrefill}
                sliderRowRef={sliderRowRef}
                onSliderRowLayout={onSliderRowLayout}
                amountFieldRef={amountFieldRef}
              />
            )}
          </ScrollView>
        </View> : null}
        </Animated.View>
      </View>

      <Animated.View
        style={[
          styles.panel,
          { top: panelRest, bottom: -panelRest },
          panelStyle,
          {
            opacity: upperHeight > 0 ? 1 : 0,
          },
        ]}
      >
        <Animated.ScrollView
          ref={accountScrollRef}
          style={styles.panelScroll}
          scrollEnabled={active && !tradeBusy}
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={16}
          refreshControl={
            // Android: mounting or unmounting the control re-wraps the list in a
            // new native view and silently resets its scroll offset to 0, while
            // the sheet's shared scroll value still says "fully raised" — so the
            // panel went blank right after a scroll (the empty block above
            // Portfolio). Keep it mounted and only switch it on at the top.
            // iOS has no `enabled`, and re-mounting there keeps the offset, so it
            // keeps the mount-only-when-allowed rule (#843).
            Platform.OS === 'android' || refreshAllowed ? (
              <RefreshControl
                enabled={refreshAllowed}
                refreshing={walletRefreshing}
                onRefresh={onWalletRefresh}
                tintColor={color.gold}
              />
            ) : undefined
          }
          onScroll={onAccountScroll}
          contentContainerStyle={{ minHeight: viewportHeight + panelRest }}
        >
          <Animated.View style={[styles.accounts, { paddingBottom: 24 + panelRest }, panelLiftStyle]}>
            {/* Portfolio table (#769): the only account list the Wallet shows. */}
            <PortfolioSection
              solana={chainAddress('solana')}
              evm={summaryEvm}
              summaryState={walletSummary}
              onSelectApp={(app) => {
                if (!tradeBusy) appViewDispatch({ type: 'select', app });
              }}
            />
            {chainAddress('solana') && (
              <Pressable accessibilityRole="button" style={{ paddingVertical: 14 }}
                onPress={() => {
                  if (!tradeBusy) appViewDispatch({ type: 'select', app: 'pacifica' });
                }}>
                <Text style={styles.description}>Pacifica · Manage exits</Text>
              </Pressable>
            )}
            <AccountBody
              dormantNotices={dormantNotices}
              showSolana={showSolana}
              onConnect={onConnect}
              chains={chains}
              chainAddress={chainAddress}
              chainBalance={chainBalance}
              onDisconnectChain={onDisconnectChain}
            />
          </Animated.View>
        </Animated.ScrollView>
        {/* App view shell (#771) covers the Portfolio until back is pressed.
            Every Portfolio app row selects it (#856, #855, #857, #774) —
            Table, Map and Cards share the one dispatcher; onSelectApp
            dispatches `select`. */}
        {appView.selectedApp ? (
          <AppView
            app={appView.selectedApp}
            solana={chainAddress('solana')}
            evm={summaryEvm}
            onBack={() => appViewDispatch({ type: 'back' })}
            onSwapFromSpot={(mint) => {
              appViewDispatch({ type: 'back' });
              setSwapFromSpot(mint);
              lowerPanel();
            }}
            onOpenMove={(prefill) => {
              appViewDispatch({ type: 'back' });
              openMoveWithPrefill(prefill);
              lowerPanel();
            }}
            style={styles.appViewOverlay}
          />
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wallet: { flex: 1, overflow: 'hidden', backgroundColor: color.gold },
  upper: { paddingHorizontal: color.composerInset, paddingBottom: 34, backgroundColor: color.gold },
  // One fixed action-frame height in every mode and state (issue #715).
  actionBody: { height: WALLET_ACTION_BODY_HEIGHT, overflow: 'hidden' },
  actionBodyScroll: { flex: 1 },
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    overflow: 'hidden',
    backgroundColor: color.navy,
    boxShadow: '0 -6px 22px rgba(3,31,44,0.22), 0 -2px 6px rgba(3,31,44,0.15)',
  },
  panelScroll: { flex: 1 },
  accounts: { padding: 14, paddingBottom: 24, gap: 12 },
  disconnected: { paddingVertical: 14, gap: 12 },
  accountTitle: { color: color.text, fontSize: 17, fontWeight: '700' },
  description: { color: color.dim, fontSize: 14, lineHeight: 20 },
  connect: {
    minHeight: 44,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.gold,
  },
  connectLabel: { color: color.navy, fontSize: 14, fontWeight: '700' },
  // App view shell (#771): fills the Portfolio panel while an app is open.
  appViewOverlay: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
});
