import { useReportWalletBusy } from "./wallet-visibility";
import { memo, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from "react";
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
  useReducedMotion,
  useAnimatedScrollHandler,
  useSharedValue,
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
import type { PortfolioBalance } from "./value-history";
import { PortfolioOverview } from "@/features/wallet/components/PortfolioOverview";
import type { AssetSelection } from "./components/AssetTray";
import { useHoldings } from "@/features/wallet/components/Holdings";
import { useWalletProfileLauncher } from "@/features/perps/profile/launcher";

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
  onWalletEntry,
  active,
  surfaceVersion,
  chains,
  chainAddress,
  walletSelected,
  walletSessionKey,
  chainBalance,
  summaryEvm,
  walletSummary,
  portfolioSummary = walletSummary.summary,
  legacyFunded,
  resolving,
  walletTotals,
  walletSources,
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
  hidden = false,
  onToggleHidden = () => {},
  onWalletScroll,
  onCoverChange,
  compactProgress,
  scrollToTopRef,
  onCompactValue,
}: {
  onWalletEntry?: (entry: "amount" | "search" | null) => void;
  active: boolean;
  surfaceVersion: number;
  walletSelected: boolean;
  walletSessionKey: string;
  chains: readonly Chain[];
  chainAddress: (chain: Chain) => string | null;
  chainBalance: (chain: Chain) => number | null;
  /** Summary calls' `evm`: the Polymarket deposit wallet, null until resolved (#1005). */
  summaryEvm: string | null;
  /** The one `useWalletSummary` result (#1013): Home owns the summary call;
   *  forwarded to PortfolioSection as `summaryState`, so pull-to-refresh and
   *  any Retry (either view, any row) refetch both from the same state. */
  walletSummary: UseWalletSummaryResult;
  portfolioSummary?: UseWalletSummaryResult["summary"];
  legacyFunded?: boolean;
  resolving?: boolean;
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
  hidden?: boolean;
  onToggleHidden?: () => void;
  compactProgress?: import("react-native-reanimated").SharedValue<number>;
  onCoverChange?: (covered: boolean) => void;
  onWalletScroll?: (scrolledPastBalance: boolean) => void;
  scrollToTopRef?: React.MutableRefObject<(() => void) | null>;
  onCompactValue?: (value: PortfolioBalance) => void;
}) {
  // Ordinary Wallet entry is holdings only. A mode becomes active only from
  // an explicit control or navigation hand-off.
  const reduced = useReducedMotion();
  const lastMode = useRef<WalletActionMode>("swap");
  const gripRef = useRef<View>(null);
  const triggerRef = useRef<View | null>(null);
  const [assetExpanded, setAssetExpanded] = useState(false);
  const [assetSelection, selectAsset] = useState<AssetSelection | null>(null);
  const rowTarget = useRef<React.RefObject<View | null> | null>(null);
  const rememberTarget = useCallback((node: View | null) => {
    rowTarget.current = null;
    triggerRef.current = node;
  }, []);
  const gesture = useRef({ time: 0, y: 0, speed: 0 });
  const measuredFit = useRef(0);
  const [expanded, setExpanded] = useState(false);
  const [pull, setPull] = useState(0);
  const dragging = useRef(false);
  const hostHeight = useRef(0);
  const dragOrigin = useRef(0);
  const [committedMode, setModeState] = useState<WalletActionMode | null>(null);
  const mode = committedMode ?? (pull > 0 ? lastMode.current : null);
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
  useReportWalletBusy(tradeBusy);
  const [selectedSpotMint, setSelectedSpotMint] = useState<string | null>(null);
  const [selectedSpotAssetKey, setSelectedSpotAssetKey] = useState<string | null>(null);
  const [selectedHoldingKey, setSelectedHoldingKey] = useState<string | null>(null);
  const handledPrefillMint = useRef<string | null>(null);
  const handledOpenApp = useRef<string | null>(null);
  useEffect(() => {
    if (committedMode) {
      if(lastMode.current!==committedMode)measuredFit.current=0;
      lastMode.current = committedMode;
      setPull(0);
    } else setExpanded(false);
  }, [committedMode]);
  const setMode = useCallback(
    (next: WalletActionMode) => {
      if (tradeBusy) return;
      Keyboard.dismiss();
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
    setSelectedHoldingKey(null);
    setSelectedSpotMint(null);
    setSelectedSpotAssetKey(null);
    appViewDispatch({ type: "back" });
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
  const [viewport, setViewport] = useState(0);
  const [overviewHeight, setOverviewHeight] = useState(0);
  const [contracted, setContracted] = useState(false);
  const [holdingsInView, setHoldingsInView] = useState(false);

  const [swapChartSelection, setSwapChartSelection] = useState<WalletChartSelection | null>(null);
  const [swapKeyboardVisible, setSwapKeyboardVisible] = useState(false);
  const [formEntry, setFormEntry] = useState<"amount" | "recipient" | null>(null);
  const entry = mode === "send" || mode === "move" ? formEntry : mode === "swap" && swapKeyboardVisible ? "amount" : null;
  const entering = entry === "amount";
  const [dismissPicker, setDismissPicker] = useState<(() => void) | null>(null);
  const registerDismiss = useCallback((close: (() => void) | null) => setDismissPicker(() => close), []);
  const [searching, setSearching] = useState(false);
  const [compactThreshold, setCompactThreshold] = useState(Infinity);
  const wasActive = useRef(active);
  const { sliderRowRef, onSliderRowLayout, amountFieldRef } = useWalletKeyboardLift();
  useEffect(() => {
    const nativeKeyboard = entry === "recipient" || (mode === "swap" && searching);
    onWalletEntry?.(!active ? null : entering ? "amount" : nativeKeyboard ? "search" : null);
  }, [active, mode, entering, entry, searching, onWalletEntry]);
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
  );

  // "Wallet change resets it" (#771): the app view belongs to the wallet it
  // was opened from, and the Wallet's two embedded wallets are the two
  // chain addresses this surface already shows. The reducer bails out while
  // the id is unchanged, so repeated syncs never loop or reset.
  const walletId = `${chainAddress("solana") ?? ""}|${chainAddress("evm") ?? ""}`;
  const previewScope = JSON.stringify([walletId, summaryEvm, hidden]);
  const [savedPreview, setPreview] = useState<{ scope: string; node: ReactNode } | null>(null);
  const savePreview = useCallback((node: ReactNode) => {
    setPreview({ scope: previewScope, node });
  }, [previewScope]);
  const preview = savedPreview?.scope === previewScope ? savedPreview.node : null;
  const previousWalletId = useRef(walletId);
  useEffect(() => {
    appViewDispatch({ type: "wallet-change", walletId });
    if (previousWalletId.current !== walletId) {
      previousWalletId.current = walletId;
      setModeState(null);
      setSwapPrefill(null);
      setMovePrefill(null);
      setSelectedSpotMint(null);
      setSelectedSpotAssetKey(null);
      setSelectedHoldingKey(null);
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
    if (!tradeBusy) {
      setSelectedHoldingKey(null);
      setSelectedSpotMint(null);
      setSelectedSpotAssetKey(null);
    }
    if (openApp === "wallet") {
      if (!tradeBusy) {
        appViewDispatch({ type: "back" });
        setModeState(null);
        setMovePrefill(null);
      }
      onOpenAppHandled?.();
      return;
    }
    if (openApp === "swap") {
      appViewDispatch({ type: "back" });
      if (!tradeBusy) {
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
    setModeState(null);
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
      if (Keyboard.isVisible()) {
        Keyboard.dismiss();
        return true;
      }
      if (mode === "move" && dismissPicker) {
        dismissPicker();
        return true;
      }
      if (entering) {
        amountFieldRef.current?.blur();
        setFormEntry(null);
        setSwapKeyboardVisible(false);
        return true;
      }
      if (mode === "swap" && dismissPicker) {
        dismissPicker();
        return true;
      }
      if (tradeBusy) return true;
      if (selectedHoldingKey) setSelectedHoldingKey(null);
      else if (appView.selectedApp === "spot" && selectedSpotMint) {
        setSelectedSpotMint(null);
        setSelectedSpotAssetKey(null);
      } else if (appView.selectedApp) appViewDispatch({ type: "back" });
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
    entering,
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
      if (tradeBusy) return;
      setMovePrefill(pre);
      // Each idle handoff consumes a new mount-time prefill.
      setMoveHandoff((n) => n + 1);
      setModeState("move");
    },
    [tradeBusy],
  );

  const holdingKey = useCallback(
    (item: Holding) => JSON.stringify([
      walletId, walletSessionKey, summaryEvm, item.assetKey, item.kind, item.mint, item.decimals,
    ]),
    [walletId, walletSessionKey, summaryEvm],
  );
  const openHolding = useCallback(
    (item: Holding) => {
      if (tradeBusy) return;
      setSelectedHoldingKey(holdingKey(item));
    },
    [tradeBusy, holdingKey],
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
  const selectedRows = selectedHoldingKey && solanaAddress
    ? holdingsRead.data?.items.filter((item) => holdingKey(item) === selectedHoldingKey)
    : undefined;
  const selectedHolding = selectedRows?.length === 1 ? selectedRows[0] : null;
  useLayoutEffect(() => {
    if (selectedHoldingKey && !selectedHolding) setSelectedHoldingKey(null);
  }, [selectedHoldingKey, selectedHolding]);
  const tokenDetailOpen =
    selectedHolding !== null || (appView.selectedApp === "spot" && selectedSpotMint !== null);

  const actionCovered = !!mode || !!appView.selectedApp || tokenDetailOpen;
  const setRefreshAtTop = useCallback((atTop: boolean) => setRefreshAllowed(atTop), []);
  const setHoldingsPosition = useCallback((atHoldings: boolean) => {
    setHoldingsInView((current) => (current === atHoldings ? current : atHoldings));
  }, []);
  const onAccountScroll = useAnimatedScrollHandler(
    {
      onScroll: (event) => {
        portfolioScroll.value = event.contentOffset.y;
        if (compactProgress)
          compactProgress.value = reduced
            ? Number(event.contentOffset.y > compactThreshold)
            : Math.max(
                0,
                Math.min(1, (event.contentOffset.y / Math.max(1, holdingsOffset.value) - 0.82) / 0.16),
              );
        runOnJS(setRefreshAtTop)(event.contentOffset.y <= 1);
        runOnJS(setContracted)(!reduced && event.contentOffset.y >= holdingsOffset.value * 0.22);
        runOnJS(setHoldingsPosition)(event.contentOffset.y >= holdingsOffset.value - 1);
        if (onWalletScroll) runOnJS(onWalletScroll)(event.contentOffset.y > compactThreshold);
      },
    },
    [
      setRefreshAtTop,
      setHoldingsPosition,
      portfolioScroll,
      onWalletScroll,
      compactThreshold,
      reduced,
      compactProgress,
    ],
  );
  const [detailEpoch, refreshDetails] = useState(0);
  const retryWalletData = useCallback(() => {
    refreshDetails((n) => n + 1);
    walletSummary.retry();
    holdingsRead.retry();
  }, [walletSummary, holdingsRead]);
  const scrollToHolding = useCallback((offset: number) => {
    accountScrollRef.current?.scrollTo({ y: Math.max(0, holdingsOffset.value + offset), animated: false });
  }, [holdingsOffset]);
  const profile = useWalletProfileLauncher({
    identity: JSON.stringify([walletId, walletSessionKey, summaryEvm]),
    active,
    selected: walletSelected,
    blocked: actionCovered || !!assetSelection || tradeBusy || !!openApp || !!prefillMint,
    hidden,
    offset: () => portfolioScroll.value - holdingsOffset.value,
    scrollTo: scrollToHolding,
  });
  const restoreTarget = useRef({
    get current() {
      return rowTarget.current ? rowTarget.current.current ?? profile.heading.current : triggerRef.current ?? gripRef.current;
    },
  });
  // Header and accessibility actions can scroll without a touch or drag.
  const releaseAnchor = profile.release;
  const jumpTo = useCallback((y: number) => {
    releaseAnchor();
    accountScrollRef.current?.scrollTo({ y, animated: !reduced });
  }, [releaseAnchor, reduced]);
  const toggleHoldingsView = useCallback(() => {
    const nextIsHoldings = !holdingsInView;
    setHoldingsInView(nextIsHoldings);
    jumpTo(nextIsHoldings ? holdingsOffset.value : 0);
  }, [holdingsInView, holdingsOffset, jumpTo]);
  const holdingsPanel = useHoldings({
    detailEpoch,
    profile,
    active,
    viewport,
    scroll: portfolioScroll,
    headingTop: holdingsOffset,
    revealRow: (y) => jumpTo(holdingsOffset.value + y),
    reset: profile.abandoned || (!active && !tradeBusy && !profile.preserve),
    resolving,
    sources: walletSources,
    solana: solanaAddress,
    evm: summaryEvm,
    summaryState: {
      summary: portfolioSummary,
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
    assetActions: {
      solanaConnected,
      selection: assetSelection,
      select: (next) => {
        if (!next) setAssetExpanded(false);
        selectAsset(next);
      },
      active: active && walletSelected && !actionCovered && !tradeBusy && !openApp && !prefillMint,
      owner: JSON.stringify([walletId, walletSessionKey]),
      swap: setSwapFromSpot,
      move: openMoveFromHolding,
      transfer: runSpotAction,
      rememberLiquidity: profile.rememberLiquidity,
    },
    renderTokens: (items, open, allocation) => (
      <HeldTokens
        rememberTarget={(ref) => { rowTarget.current = ref; }}
        creditProvided={/coingecko/i.test(holdingsRead.data?.attribution ?? '')}
        allocation={allocation}
        items={items}
        summary={walletSummary.summary}
        hidden={hidden}
        open={open ?? openHolding}
      />
    ),

    holdingsInView,
  });
  const assetTray = holdingsPanel.assetTray;
  const covered = actionCovered || !!assetTray;
  useEffect(() => {
    onCoverChange?.(covered);
  }, [onCoverChange, covered]);
  const showSolana = solanaConnected && chains.includes("solana");
  useEffect(() => {
    if (!scrollToTopRef) return;
    scrollToTopRef.current = !active || covered ? null : () => jumpTo(0);
    return () => {
      scrollToTopRef.current = null;
    };
  }, [scrollToTopRef, active, covered, jumpTo]);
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
      setSelectedSpotMint(null);
      setSelectedSpotAssetKey(null);
      appViewDispatch({ type: "back" });
    }
  }, [active, tradeBusy, prefillMint, openApp, mode, selectedHoldingKey]);

  return (
    <View
      style={styles.wallet}
      onLayout={(e) => {
        hostHeight.current = e.nativeEvent.layout.height;
      }}
    >
      <View
        collapsable={false}
        style={{ flex: 1, opacity: covered ? 0 : 1 }}
        pointerEvents={covered ? "none" : "auto"}
        aria-hidden={covered}
        accessibilityElementsHidden={covered}
        importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
      >
        <Animated.ScrollView
          ref={accountScrollRef}
          onTouchStart={profile.release}
          onScrollBeginDrag={profile.release}
          onContentSizeChange={profile.restore}
          style={styles.panelScroll}
          onLayout={(e) => setViewport(e.nativeEvent.layout.height)}
          aria-hidden={covered}
          scrollEnabled={active && !tradeBusy && !covered}
          stickyHeaderIndices={[1]}
          pointerEvents={covered ? "none" : "auto"}
          accessibilityElementsHidden={covered}
          importantForAccessibility={
            covered ? "no-hide-descendants" : "auto"
          }
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={onAccountScroll}
          refreshControl={
            <RefreshControl
              enabled={refreshAllowed}
              refreshing={walletRefreshing}
              onRefresh={() => {
                refreshDetails((n) => n + 1);
                onWalletRefresh();
              }}
              tintColor={color.gold}
            />
          }
          contentContainerStyle={[styles.accounts, { minHeight: viewport + overviewHeight }]}
        >
          <PortfolioOverview
            contracted={contracted}
            solana={solanaAddress}
            evm={summaryEvm}
            active={active}
            hidden={hidden}
            toggle={onToggleHidden}
            summary={portfolioSummary}
            scroll={portfolioScroll}
            legacyFunded={legacyFunded}
            resolving={resolving}
            totals={walletTotals}
            walletSources={walletSources}
            summaryLoading={walletSummary.loading}
            holdings={holdingsRead}
            refreshKey={walletRefreshing ? 1 : 0}
            clearPin={holdingsPanel.clearPin}
            onPreviewChange={savePreview}
            onCompactValue={onCompactValue}
            onMainBalanceBottom={setCompactThreshold}
          />
          <View
            aria-hidden={covered}
            importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
            onLayout={(event) => {
              const old = holdingsOffset.value;
              const next = event.nativeEvent.layout.y;
              if (old > 0 && old !== next && portfolioScroll.value >= old - 1) {
                accountScrollRef.current?.scrollTo({
                  y: portfolioScroll.value + next - old,
                  animated: false,
                });
              }
              holdingsOffset.value = next;
              setOverviewHeight(event.nativeEvent.layout.y);
            }}
          >
            {holdingsPanel.header}
          </View>
          <View aria-hidden={covered} style={{ paddingBottom: 16 }}>
            {holdingsPanel.body}
          </View>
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
      </View>
      <View
        collapsable={false}
        style={[styles.actionDock, !active && styles.actionDockInactive, covered && { opacity: 0 }]}
        pointerEvents={pull || !covered ? "auto" : "none"}
        accessibilityElementsHidden={covered}
        importantForAccessibility={
          covered ? "no-hide-descendants" : "auto"
        }
      >
        <Pressable
          ref={gripRef}
          accessibilityRole="button"
          accessibilityLabel="Expand wallet actions"
          disabled={tradeBusy}
          onPress={() => {
            if (!dragging.current) setMode(lastMode.current);
            dragging.current = false;
          }}
          onTouchStart={(e) => {
            dragging.current = false;
            rememberTarget(gripRef.current);
            gesture.current = { time: e.nativeEvent.timestamp, y: e.nativeEvent.pageY, speed: 0 };
            dragOrigin.current = e.nativeEvent.pageY;
          }}
          onTouchMove={(e) => {
            const dy = dragOrigin.current - e.nativeEvent.pageY;
            const { pageY: y, timestamp: time } = e.nativeEvent;
            gesture.current = {
              time,
              y,
              speed: (gesture.current.y - y) / Math.max(8, time - gesture.current.time),
            };
            if (Math.abs(dy) > 5) dragging.current = true;
            if (!tradeBusy && dragging.current)
              setPull(Math.min(Math.max(0, hostHeight.current - 104), Math.max(0, dy)));
          }}
          onTouchEnd={(e) => {
            const dy = dragOrigin.current - e.nativeEvent.pageY;
            setPull(0);
            const velocity = e.nativeEvent.timestamp - gesture.current.time < 80 ? gesture.current.speed : 0;
            const projected = 105 + dy + Math.max(-1, Math.min(1, velocity)) * 120;
            const fit = Math.min(hostHeight.current, measuredFit.current || hostHeight.current * 0.65);
            if (!tradeBusy && dragging.current && projected > (105 + fit) / 2) {
              setExpanded(projected > (hostHeight.current + fit) / 2);
              setMode(lastMode.current);
            }
          }}
          onTouchCancel={() => {
            dragging.current = true;
            setPull(0);
          }}
          style={{ opacity: pull ? 0 : 1, height: 30, alignItems: "center", justifyContent: "center" }}
        >
          <View style={{ width: 48, height: 5, borderRadius: 4, backgroundColor: "#6B95A1" }} />
        </Pressable>

        <MemoModeSwitch rememberTarget={rememberTarget} mode={mode} locked={tradeBusy} onSelect={setMode} />
      </View>
      <ActionTray
        walletDock={
          assetTray ? {
            expanded: assetExpanded,
            setExpanded: setAssetExpanded,
            onBack: assetTray.back ?? assetTray.dismiss,
          } : mode
            ? {
                expanded,
                setExpanded,
                amountForm: mode === "send" || mode === "move",
                pulledHeight: pull ? 105 + pull : undefined,
                measuredFit,
              }
            : undefined
        }
        restoreFocusRef={restoreTarget.current}
        swap={mode === "swap"}
        entering={entering}
        recipient={entry === "recipient"}
        searching={searching}
        dismissEntry={() => {
          if (mode === "move" && dismissPicker) return dismissPicker();
          amountFieldRef.current?.blur();
          setFormEntry(null);
          setSwapKeyboardVisible(false);
        }}
        visible={(mode !== null || selectedHolding !== null || !!assetTray) && (active || tradeBusy)}
        title={
          assetTray ? assetTray.title : mode ? `${mode[0].toUpperCase()}${mode.slice(1)}` : (selectedHolding?.symbol ?? "Wallet actions")
        }
        onDismiss={() => {
          if ((mode === "swap" || mode === "move") && dismissPicker) {
            if (Keyboard.isVisible()) Keyboard.dismiss();
            else dismissPicker();
            return;
          }
          if (assetTray) return assetTray.dismiss();
          if (!tradeBusy) {
            setModeState(null);
            setSelectedHoldingKey(null);
          }
        }}
        locked={tradeBusy && !((mode === "swap" || mode === "move") && dismissPicker)}
        keyboardHandledByParent
        above={
          assetTray ? (
            assetTray.chart ? <TokenChart adaptive {...assetTray.chart} /> : assetTray.direct ? null : preview
          ) : mode === "swap" ? (
            swapChartSelection ? (
              <TokenChart adaptive {...swapChartSelection} />
            ) : null
          ) : mode ? (
            preview
          ) : null
        }
        footer={
          assetTray ? assetTray.footer : selectedHolding || entry ? undefined : (
            <MemoModeSwitch mode={mode} locked={tradeBusy} onSelect={setMode} />
          )
        }
      >
        {assetTray ? assetTray.body : selectedHolding && mode === null ? (
          <WalletPosition
            solana={solanaAddress}
            mint={selectedHolding.mint}
            assetKey={selectedHolding.assetKey}
            onSelectHolding={openHolding}
            displayValues={holdingsPanel.spotValues}
            actionsLocked={holdingsPanel.spotLocked}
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
            hidden={hidden}
            active={active}
            amountFieldRef={amountFieldRef}
            onEntryChange={setFormEntry}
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
            active={active}
            hidden={hidden}
            onEntryChange={setFormEntry}
            onPickerDismiss={registerDismiss}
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
            hidden={hidden}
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
    paddingHorizontal: 16,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderColor: "#185A70",
    borderTopWidth: StyleSheet.hairlineWidth,
    backgroundColor: "#063343",
  },
  actionDockInactive: { backgroundColor: color.navy },
  panelScroll: { flex: 1 },
  accounts: { paddingHorizontal: 16, paddingBottom: 24, gap: 4 },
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
