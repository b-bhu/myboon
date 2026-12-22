import { memo, useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import {
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Animated, {
  runOnJS,
  useAnimatedScrollHandler,
  useSharedValue,
  useReducedMotion,
} from "react-native-reanimated";
import type { Chain } from "@/features/chain/chain.contract";
import { openAppSelect } from "@/features/home/open-app-param";
import { swapTheme as color } from "@/features/swap/swap.theme";
import { WalletModeSwitch } from "@/features/wallet/components/WalletModeSwitch";
import { ActionTray } from "@/components/ui/ActionTray";
import { type WalletActionMode } from "@/features/wallet/wallet-mode";
import {
  WalletActionPanel,
  type SwapPrefill,
  type WalletChartSelection,
} from "@/features/wallet/WalletActionPanel";
import { useWalletKeyboardLift } from "@/features/wallet/useWalletKeyboardLift";
import { AppView } from "@/features/wallet/app-view/AppView";
import { initialWalletAppView, walletAppViewReducer } from "@/features/wallet/app-view.state";
import { ReceivePanel } from "@/features/wallet/components/ReceivePanel";
import { WalletNotConnectedPanel } from "@/features/wallet/components/WalletNotConnectedPanel";
import { SendPanel } from "@/features/wallet/components/SendPanel";
import { MovePanel } from "@/features/wallet/components/MovePanel";
import type { MovePrefill } from "@/features/wallet/move-prefill";
import { PortfolioOverview } from "@/features/wallet/components/PortfolioOverview";
import { useHoldings } from "@/features/wallet/components/Holdings";

import { useWalletRead } from "@/features/wallet/components/WalletRead";
import { ChainRow } from "@/features/wallet/components/ChainRow";
import { LegalLinks } from "@/features/wallet/components/LegalLinks";
import type { UseWalletSummaryResult } from "@/features/wallet/useWalletSummary";
import {
  type WalletProtocolId,
  type WalletSourcesState,
  type WalletTotals,
} from "@/features/wallet/wallet.types";
import type { Holding, WalletHoldings } from "@myboon/shared/wallet-summary";
import { HeldTokens } from "@/features/wallet/components/HeldTokens";
import { TokenChart } from "@/features/wallet/components/WalletChart";
import { WalletPosition } from "@/features/wallet/app-view/WalletPosition";

const MemoActionPanel = memo(WalletActionPanel);
const MemoModeSwitch = memo(WalletModeSwitch);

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
          <Text style={styles.description}>Connect to see Spot, Perps and Meteora accounts.</Text>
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
  onSwapEntry,
  active,
  surfaceVersion,
  chains,
  chainAddress,
  chainBalance,
  summaryEvm,
  walletSummary,
  walletTotals,
  walletSources,
  solanaConnected,
  onDisconnectChain,
  walletRefreshing,
  refreshKey = 0,
  resolving = false,
  legacyFunds = false,
  onWalletRefresh,
  onConnect,
  dormantNotices,
  prefillMint,
  onPrefillHandled,
  openApp,
  onOpenAppHandled,
  hidden = false,
  onToggleHidden = () => {},
  onWalletScroll,
  scrollToTopRef,
  onCompactValue,
}: {
  onSwapEntry?: (entry: "amount" | "search" | null) => void;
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
  refreshKey?: number;
  resolving?: boolean;
  legacyFunds?: boolean;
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
  hidden?: boolean;
  onToggleHidden?: () => void;
  onWalletScroll?: (scrolledPastBalance: boolean) => void;
  scrollToTopRef?: React.MutableRefObject<(() => void) | null>;
  onCompactValue?: (value: string) => void;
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
  const [swapHandoff, bumpSwap] = useState(0);
  const lastMode = useRef<WalletActionMode>("swap");
  const gripRef = useRef<View>(null);
  const [headingY, measureHeading] = useState(0);
  const [hostHeight, measureHost] = useState(0);
  const [dragHeight, dragTo] = useState<number>();
  const drag = useRef({ y: 0, start: 0, moved: false });
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (mode) lastMode.current = mode;
    else setExpanded(false);
  }, [mode]);
  const [tradeBusy, setTradeBusy] = useState(false);
  const [selectedSpotMint, setSelectedSpotMint] = useState<string | null>(null);
  const [selectedSpotAssetKey, setSelectedSpotAssetKey] = useState<string | null>(null);
  const [selectedHoldingKey, setSelectedHoldingKey] = useState<string | null>(null);
  const handledPrefillMint = useRef<string | null>(null);
  const handledOpenApp = useRef<string | null>(null);
  const setMode = useCallback(
    (next: WalletActionMode) => {
      if (tradeBusy) return;
      Keyboard.dismiss?.();
      setExpanded(false);
      setSelectedHoldingKey(null);
      setSwapPrefill(null);
      setMovePrefill(null);
      setModeState((current) => (current === next ? null : next));
    },
    [tradeBusy],
  );
  // Called by the Spot token row's Swap action (#844). #1065: it also clears
  // any Move prefill — leaving Move through the Spot hand-off ends it.
  const setSwapFromSpot = useCallback((mint: string) => {
    bumpSwap((n) => n + 1);
    setSelectedHoldingKey(null);
    setSwapPrefill({ mint, source: "spot" });
    setMovePrefill(null);
    setModeState("swap");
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
  const [refreshAllowed, setRefreshAllowed] = useState(true);
  const accountScrollRef = useRef<Animated.ScrollView>(null);
  const portfolioScroll = useSharedValue(0);
  const holdingsOffset = useSharedValue(0);
  const [holdingsInView, setHoldingsInView] = useState(false);
  const [swapChartSelection, setSwapChartSelection] = useState<WalletChartSelection | null>(null);
  const [swapKeyboardVisible, setSwapKeyboardVisible] = useState(false);
  const [dismissPicker, setDismissPicker] = useState<(() => void) | null>(null);
  const registerDismiss = useCallback((close: (() => void) | null) => setDismissPicker(() => close), []);
  const [searching, setSearching] = useState(false);
  const [compactThreshold, setCompactThreshold] = useState(0);
  const wasActive = useRef(active);
  const { sliderRowRef, onSliderRowLayout, amountFieldRef } = useWalletKeyboardLift();
  useEffect(() => {
    onSwapEntry?.(
      active && mode === "swap" ? (swapKeyboardVisible ? "amount" : searching ? "search" : null) : null,
    );
  }, [active, mode, swapKeyboardVisible, searching, onSwapEntry]);
  useEffect(() => {
    const hide = Keyboard.addListener("keyboardDidHide", () => setSearching(false));
    return () => hide.remove();
  }, []);
  useEffect(() => {
    if (mode !== "swap") {
      setSearching(false);
      setSwapChartSelection(null);
      setSwapKeyboardVisible(false);
    }
  }, [mode]);
  const solanaAddress = chainAddress("solana");
  const holdingsRead = useWalletRead<WalletHoldings>(
    `${solanaAddress ?? ""}|${summaryEvm ?? ""}`,
    active && solanaAddress ? "/wallet/holdings?" + new URLSearchParams({ solana: solanaAddress }) : null,
    refreshKey,
  );

  // "Wallet change resets it" (#771): the app view belongs to the wallet it
  // was opened from, and the Wallet's two embedded wallets are the two
  // chain addresses this surface already shows. The reducer bails out while
  // the id is unchanged, so repeated syncs never loop or reset.
  const walletId = `${chainAddress("solana") ?? ""}|${chainAddress("evm") ?? ""}`;
  const previousWalletId = useRef(walletId);
  const previousDeposit = useRef(summaryEvm);
  useEffect(() => {
    appViewDispatch({ type: "wallet-change", walletId });
    // Initial deposit resolution must not consume an in-progress handoff.
    const changedDeposit = previousDeposit.current && previousDeposit.current !== summaryEvm && !resolving;
    if (previousWalletId.current !== walletId || (changedDeposit && !tradeBusy)) {
      appViewDispatch({ type: "back" });
      previousWalletId.current = walletId;
      setModeState(null);
      setTradeBusy(false);
      setExpanded(false);
      dragTo(undefined);
      accountScrollRef.current?.scrollTo({ y: 0, animated: false });
      setSwapChartSelection(null);
      lastMode.current = "swap";
      setSwapPrefill(null);
      setMovePrefill(null);
      setSelectedSpotMint(null);
      setSelectedSpotAssetKey(null);
      setSelectedHoldingKey(null);
    }
    if (!resolving && !tradeBusy) previousDeposit.current = summaryEvm;
  }, [walletId, summaryEvm, resolving, tradeBusy]);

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
    if (openApp === "swap") {
      appViewDispatch({ type: "back" });
      if (!tradeBusy) {
        bumpSwap((n) => n + 1);
        setSelectedHoldingKey(null);
        setSwapPrefill(null);
        setMovePrefill(null);
        setModeState("swap");
      }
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
  }, [openApp, appViewDispatch, onOpenAppHandled, tradeBusy, setMode]);

  // #1139: with an app view open and the Wallet the active destination,
  // Android Back closes the app view and nothing else. Nothing is subscribed
  // without an app view, so Back behaves as before (leaves the Wallet).
  // Subscribed only while the view is open, so RN's LIFO back chain reaches
  // this handler before the navigator's pop. A sheet or modal above the view
  // (TP/SL, Manage, cash-out) is an RN Modal: its dialog takes Back first, as
  // today, and this handler never sees that press.
  useEffect(() => {
    if (
      Platform.OS !== "android" ||
      !active ||
      (!appView.selectedApp && mode === null && selectedHoldingKey === null)
    )
      return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (Keyboard.isVisible?.()) {
        Keyboard.dismiss();
        return true;
      }
      if (mode === "swap" && swapKeyboardVisible) {
        amountFieldRef.current?.blur();
        setSwapKeyboardVisible(false);
        return true;
      }
      if (mode === "swap" && dismissPicker) {
        dismissPicker();
        return true;
      }
      if (mode === "swap" && tradeBusy) return false;
      if (appView.selectedApp === "spot" && selectedSpotMint) {
        setSelectedSpotMint(null);
        setSelectedSpotAssetKey(null);
        return true;
      }
      if (tradeBusy) return true;
      if (selectedHoldingKey) setSelectedHoldingKey(null);
      else if (appView.selectedApp) appViewDispatch({ type: "back" });
      else if (!tradeBusy) setModeState(null);
      return true;
    });
    return () => subscription.remove();
  }, [
    active,
    appView.selectedApp,
    mode,
    tradeBusy,
    selectedHoldingKey,
    swapKeyboardVisible,
    dismissPicker,
    amountFieldRef,
    selectedSpotMint,
  ]);

  // #1065: the Polymarket app view's strip (via AppView's onOpenMove) opens
  // Move with the prefill and the view closes alongside (the inline handler
  // dispatches `back`). While a move runs, the Move body already is that run
  // (#1063): the tap still closes the view onto it, and the prefill is
  // ignored rather than overriding the run's picks. #1139: either hand-off
  // also lowers the Portfolio sheet in the same step, so the prefilled form
  // is fully visible instead of staying under the raised sheet.
  const openMoveWithPrefill = useCallback(
    (pre: MovePrefill) => {
      if (!tradeBusy) {
        setMovePrefill(pre);
        // Remount the (already-mounted, style-hidden) MovePanel so the
        // mount-time prefill is actually consumed on this hand-off.
        setMoveHandoff((n) => n + 1);
      }
      setModeState("move");
    },
    [tradeBusy],
  );

  const openHolding = useCallback(
    (item: Holding) => {
      if (tradeBusy) return;
      setSelectedHoldingKey(item.assetKey);
    },
    [tradeBusy],
  );
  const openSpotMint = useCallback(
    (mint: string) => {
      if (tradeBusy) return;
      setSelectedSpotMint(mint);
      const matches = holdingsRead.data?.items.filter((item) => item.mint === mint) ?? [];
      setSelectedSpotAssetKey(matches.length === 1 ? matches[0]!.assetKey : null);
    },
    [tradeBusy, holdingsRead.data],
  );
  const openMoveFromHolding = useCallback(
    (item: Holding) => {
      if (tradeBusy) return;
      setSelectedHoldingKey(null);
      setSelectedSpotMint(null);
      setSelectedSpotAssetKey(null);
      openMoveWithPrefill({
        fromWalletToken: {
          source: "solana",
          assetKey: item.assetKey,
          kind: item.kind,
          mint: item.mint,
          quantityRaw: item.quantityRaw,
          decimals: item.decimals,
        },
      });
    },
    [openMoveWithPrefill, tradeBusy],
  );
  const runSpotAction = useCallback(
    (action: "send" | "receive") => {
      if (tradeBusy) return;
      appViewDispatch({ type: "back" });
      setSelectedHoldingKey(null);
      setSelectedSpotMint(null);
      setSelectedSpotAssetKey(null);
      setMode(action);
    },
    [tradeBusy, setMode],
  );
  const selectedHolding =
    holdingsRead.data?.items.find((item) => item.assetKey === selectedHoldingKey) ?? null;
  const tokenDetailOpen =
    selectedHolding !== null || (appView.selectedApp === "spot" && selectedSpotMint !== null);

  const setRefreshAtTop = useCallback((atTop: boolean) => setRefreshAllowed(atTop), []);
  const setHoldingsPosition = useCallback((atHoldings: boolean) => {
    setHoldingsInView((current) => (current === atHoldings ? current : atHoldings));
  }, []);
  const onAccountScroll = useAnimatedScrollHandler(
    {
      onScroll: (event) => {
        portfolioScroll.value = event.contentOffset.y;
        runOnJS(setRefreshAtTop)(event.contentOffset.y <= 1);
        runOnJS(setHoldingsPosition)(event.contentOffset.y >= holdingsOffset.value - 1);
        if (onWalletScroll) runOnJS(onWalletScroll)(event.contentOffset.y > compactThreshold);
      },
    },
    [setRefreshAtTop, setHoldingsPosition, portfolioScroll, onWalletScroll, compactThreshold],
  );
  const reduced = useReducedMotion();
  const toggleHoldingsView = useCallback(() => {
    const nextIsHoldings = !holdingsInView;
    setHoldingsInView(nextIsHoldings);
    accountScrollRef.current?.scrollTo({
      y: nextIsHoldings ? holdingsOffset.value : 0,
      animated: !reduced,
    });
  }, [holdingsInView, holdingsOffset, reduced]);
  const retryWalletData = useCallback(() => {
    walletSummary.retry();
    holdingsRead.retry();
  }, [walletSummary, holdingsRead]);
  const holdingsPanel = useHoldings({
    solana: solanaAddress,
    evm: summaryEvm,
    summaryState: {
      summary: walletSummary.summary,
      loading: walletSummary.loading,
      error: walletSummary.error,
      errorStatus: walletSummary.errorStatus,
      retry: retryWalletData,
    },
    holdings: holdingsRead.data ?? null,
    holdingsLoading: holdingsRead.loading,
    holdingsError: holdingsRead.error ?? null,
    hidden,
    onSelectApp: (app) => {
      if (!tradeBusy) appViewDispatch({ type: "select", app });
    },
    onOpenMove: openMoveWithPrefill,
    onToggle: toggleHoldingsView,
    onToken: openHolding,
    renderTokens: (items, open, pinValue, highlight) => (
      <HeldTokens
        pinValue={pinValue}
        highlight={highlight}
        items={items}
        summary={walletSummary.summary}
        hidden={hidden}
        open={open ?? openHolding}
      />
    ),
    sources: walletSources,
    resolving,
    holdingsInView,
  });
  const showSolana = solanaConnected && chains.includes("solana");
  useEffect(() => {
    if (!scrollToTopRef) return;
    scrollToTopRef.current = () => accountScrollRef.current?.scrollTo({ y: 0, animated: !reduced });
    return () => {
      scrollToTopRef.current = null;
    };
  }, [scrollToTopRef, reduced]);
  useEffect(() => {
    const leavingWallet = wasActive.current && !active;
    wasActive.current = active;
    if (
      !active &&
      !tradeBusy &&
      !prefillMint &&
      !openApp &&
      (leavingWallet || mode !== null || selectedHoldingKey !== null)
    ) {
      setModeState(null);
      setSelectedHoldingKey(null);
    }
  }, [active, tradeBusy, prefillMint, openApp, mode, selectedHoldingKey]);

  const fit = Math.min(455, hostHeight);
  const grip = (open: boolean) => (
    <Pressable
      ref={open ? undefined : gripRef}
      accessibilityRole="button"
      accessibilityLabel={open ? "Collapse wallet actions" : "Expand wallet actions"}
      accessibilityState={{ expanded: open }}
      disabled={tradeBusy && !dismissPicker}
      style={open ? styles.openGrip : styles.gripStrip}
      onTouchStart={(e) => {
        drag.current = {
          y: e.nativeEvent.pageY,
          start: open ? (expanded ? hostHeight : fit) : 105,
          moved: false,
        };
      }}
      onTouchMove={(e) => {
        if (tradeBusy || searching || swapKeyboardVisible) return;
        const d = drag.current;
        const dy = d.y - e.nativeEvent.pageY;
        if (Math.abs(dy) < 5 && !d.moved) return;
        d.moved = true;
        dragTo(Math.max(105, Math.min(hostHeight, d.start + dy)));
      }}
      onTouchCancel={() => {
        dragTo(undefined);
        drag.current.moved = true;
      }}
      onTouchEnd={(e) => {
        const d = drag.current;
        dragTo(undefined);
        if (!d.moved || tradeBusy || searching || swapKeyboardVisible) return;
        const target = d.start + d.y - e.nativeEvent.pageY;
        if (target < (105 + fit) / 2) {
          if (open) setModeState(null);
          return;
        }
        if (!open) setMode(lastMode.current);
        setExpanded(target > (fit + hostHeight) / 2);
      }}
      onPress={(e) => {
        if (drag.current.moved && e?.nativeEvent?.identifier != null) return;
        if (Keyboard.isVisible?.()) {
          Keyboard.dismiss();
          return;
        }
        if (dismissPicker) {
          dismissPicker();
          return;
        }
        if (!tradeBusy) setMode(mode ?? lastMode.current);
      }}
    >
      <View style={styles.grip} />
    </Pressable>
  );
  return (
    <View style={styles.wallet} onLayout={(e) => measureHost(e.nativeEvent.layout.height)}>
      <Animated.ScrollView
        ref={accountScrollRef}
        style={styles.panelScroll}
        scrollEnabled={active && !tradeBusy && !mode && !appView.selectedApp && !tokenDetailOpen}
        stickyHeaderIndices={[1]}
        pointerEvents={mode === null && !tokenDetailOpen && !appView.selectedApp ? "auto" : "none"}
        accessibilityElementsHidden={mode !== null || tokenDetailOpen || !!appView.selectedApp}
        importantForAccessibility={
          mode !== null || tokenDetailOpen || !!appView.selectedApp ? "no-hide-descendants" : "auto"
        }
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={onAccountScroll}
        refreshControl={
          <RefreshControl
            enabled={refreshAllowed}
            refreshing={walletRefreshing}
            onRefresh={onWalletRefresh}
            tintColor={color.gold}
          />
        }
        contentContainerStyle={[styles.accounts, { minHeight: Math.max(0, hostHeight - 105) + headingY }]}
      >
        <PortfolioOverview
          active={active}
          hidden={hidden}
          toggle={onToggleHidden}
          scroll={portfolioScroll}
          note={[resolving ? "Resolving Polymarket…" : "", legacyFunds ? "Excludes Pacifica" : ""]
            .filter(Boolean)
            .join(" · ")}
          totals={walletTotals}
          walletSources={walletSources}
          summaryLoading={walletSummary.loading}
          holdings={holdingsRead}
          refreshKey={refreshKey}
          onCompactValue={onCompactValue}
          onMainBalanceBottom={setCompactThreshold}
        />
        <View
          onLayout={(event) => {
            holdingsOffset.value = event.nativeEvent.layout.y;
            measureHeading(event.nativeEvent.layout.y);
          }}
        >
          {holdingsPanel.header}
        </View>
        <View>{holdingsPanel.body}</View>
        {chainAddress("solana") ? (
          <Pressable
            accessibilityRole="button"
            style={{ paddingVertical: 14 }}
            onPress={() => {
              if (!tradeBusy) appViewDispatch({ type: "select", app: "pacifica" });
            }}
          >
            <Text style={styles.description}>Pacifica exits</Text>
          </Pressable>
        ) : null}
        <AccountBody
          dormantNotices={dormantNotices}
          showSolana={showSolana}
          onConnect={onConnect}
          chains={chains}
          chainAddress={chainAddress}
          chainBalance={hidden ? () => null : chainBalance}
          onDisconnectChain={onDisconnectChain}
        />
      </Animated.ScrollView>
      <View
        collapsable={false}
        style={[styles.actionDock, !active && styles.actionDockInactive]}
        pointerEvents={mode === null && !tokenDetailOpen && !appView.selectedApp ? "auto" : "none"}
        accessibilityElementsHidden={mode !== null || tokenDetailOpen || !!appView.selectedApp}
        importantForAccessibility={
          mode !== null || tokenDetailOpen || !!appView.selectedApp ? "no-hide-descendants" : "auto"
        }
      >
        {grip(false)}
        {!mode && dragHeight !== undefined && <View style={{ height: dragHeight - 105 }} />}
        <MemoModeSwitch mode={mode} locked={tradeBusy} onSelect={setMode} />
      </View>
      <ActionTray
        walletDock={
          mode
            ? {
                height: dragHeight ?? (expanded ? hostHeight : fit),
                dragging: dragHeight !== undefined,
                grip: grip(true),
              }
            : undefined
        }
        restoreFocusRef={gripRef}
        swap={mode === "swap"}
        entering={swapKeyboardVisible}
        searching={searching}
        dismissEntry={() => {
          amountFieldRef.current?.blur();
          setSwapKeyboardVisible(false);
        }}
        visible={(mode !== null || selectedHolding !== null) && (active || tradeBusy)}
        title={
          mode ? `${mode[0].toUpperCase()}${mode.slice(1)}` : (selectedHolding?.symbol ?? "Wallet actions")
        }
        onDismiss={() => {
          if (mode === "swap" && dismissPicker) {
            if (Keyboard.isVisible()) Keyboard.dismiss();
            else dismissPicker();
            return;
          }
          if (!tradeBusy) {
            setModeState(null);
            setSelectedHoldingKey(null);
          }
        }}
        locked={tradeBusy && !(mode === "swap" && dismissPicker)}
        keyboardHandledByParent
        above={mode === "swap" && swapChartSelection ? <TokenChart adaptive {...swapChartSelection} /> : null}
        footer={
          selectedHolding || swapKeyboardVisible ? undefined : (
            <MemoModeSwitch mode={mode} locked={tradeBusy} onSelect={setMode} />
          )
        }
      >
        {selectedHolding && mode === null ? (
          <WalletPosition
            solana={solanaAddress}
            mint={selectedHolding.mint}
            assetKey={selectedHolding.assetKey}
            holdings={holdingsRead.data ?? null}
            holdingsLoading={holdingsRead.loading}
            holdingsError={holdingsRead.error ?? null}
            retry={holdingsRead.retry}
            hidden={hidden}
            busy={tradeBusy}
            onClose={() => {
              if (!tradeBusy) setSelectedHoldingKey(null);
            }}
            onSwap={(mint) => {
              if (tradeBusy) return;
              setSelectedHoldingKey(null);
              setSwapFromSpot(mint);
            }}
            onMove={openMoveFromHolding}
            onSend={() => runSpotAction("send")}
            onReceive={() => runSpotAction("receive")}
          />
        ) : !solanaConnected && chains.length === 0 ? (
          <WalletNotConnectedPanel onConnect={onConnect} />
        ) : mode === "send" ? (
          <SendPanel
            solanaAddress={chainAddress("solana")}
            evmAddress={summaryEvm}
            onBusyChange={setTradeBusy}
          />
        ) : mode === "receive" ? (
          <ReceivePanel
            solanaAddress={chainAddress("solana")}
            evmAddress={chainAddress("evm")}
            chains={chains}
          />
        ) : mode === "move" ? (
          <MovePanel
            key={moveHandoff}
            solanaAddress={chainAddress("solana")}
            evmAddress={summaryEvm}
            onConnect={onConnect}
            onBusyChange={setTradeBusy}
            prefill={movePrefill ?? undefined}
            holdings={holdingsRead.data ?? null}
            holdingsLoading={holdingsRead.loading}
            holdingsError={holdingsRead.error ?? null}
            holdingsRetry={holdingsRead.retry}
            sliderRowRef={sliderRowRef}
            onSliderRowLayout={onSliderRowLayout}
            amountFieldRef={amountFieldRef}
          />
        ) : (
          <MemoActionPanel
            key={swapHandoff}
            active={active}
            controllerActive={active}
            surfaceKey={`${surfaceVersion}`}
            onBusyChange={setTradeBusy}
            onPickerDismiss={registerDismiss}
            onChartTokenChange={setSwapChartSelection}
            searching={searching}
            onSearchChange={setSearching}
            onAmountEntryChange={setSwapKeyboardVisible}
            swapPrefill={swapPrefill}
            sliderRowRef={sliderRowRef}
            onSliderRowLayout={onSliderRowLayout}
            amountFieldRef={amountFieldRef}
          />
        )}
      </ActionTray>
      {appView.selectedApp ? (
        <AppView
          app={appView.selectedApp}
          solana={chainAddress("solana")}
          evm={summaryEvm}
          onBack={() => {
            if (tradeBusy) return;
            setSelectedSpotMint(null);
            setSelectedSpotAssetKey(null);
            appViewDispatch({ type: "back" });
          }}
          onSwapFromSpot={(mint) => {
            if (tradeBusy) return;
            appViewDispatch({ type: "back" });
            setSelectedSpotMint(null);
            setSelectedSpotAssetKey(null);
            setSwapFromSpot(mint);
          }}
          onOpenMove={(prefill) => {
            if (tradeBusy) return;
            appViewDispatch({ type: "back" });
            setSelectedSpotMint(null);
            setSelectedSpotAssetKey(null);
            openMoveWithPrefill(prefill);
          }}
          holdings={holdingsRead.data ?? null}
          holdingsLoading={holdingsRead.loading}
          hidden={hidden}
          walletSummary={walletSummary.summary}
          walletSummaryLoading={walletSummary.loading}
          walletSummaryError={walletSummary.error}
          retryWalletSummary={retryWalletData}
          selectedSpotMint={appView.selectedApp === "spot" ? selectedSpotMint : null}
          selectedSpotAssetKey={selectedSpotAssetKey}
          onOpenSpotMint={openSpotMint}
          onCloseSpotToken={() => {
            if (!tradeBusy) {
              setSelectedSpotMint(null);
              setSelectedSpotAssetKey(null);
            }
          }}
          onMoveFromSpot={(item) => {
            if (tradeBusy) return;
            appViewDispatch({ type: "back" });
            openMoveFromHolding(item);
          }}
          onSendFromSpot={() => runSpotAction("send")}
          onReceiveFromSpot={() => runSpotAction("receive")}
          tradeBusy={tradeBusy}
          style={styles.appViewOverlay}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wallet: { flex: 1, overflow: "hidden", backgroundColor: color.navy },
  actionDock: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.border,
    backgroundColor: "#063343",
  },
  openGrip: {
    position: "absolute",
    left: "50%",
    marginLeft: -36,
    width: 72,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  gripStrip: { height: 30, alignItems: "center", justifyContent: "center" },
  grip: { width: 48, height: 5, borderRadius: 3, backgroundColor: "#6B95A1" },
  actionDockInactive: { backgroundColor: color.navy },
  panelScroll: { flex: 1 },
  accounts: { paddingHorizontal: 16, paddingBottom: 24, gap: 12 },
  disconnected: { paddingVertical: 14, gap: 12 },
  accountTitle: { color: color.text, fontSize: 17, fontWeight: "700" },
  description: { color: color.dim, fontSize: 14, lineHeight: 20 },
  connect: {
    minHeight: 44,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color.gold,
  },
  connectLabel: { color: color.navy, fontSize: 14, fontWeight: "700" },
  // App view shell (#771): fills the Portfolio panel while an app is open.
  appViewOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
});
