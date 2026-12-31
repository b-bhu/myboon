import { walletActions } from "./asset-sources";
import { tokenInstrument } from "./token-history";
import { tokenName } from "./components/holding-allocation";
import { balanceRevealFor } from "./wallet-visibility";
import { useWalletBack, useWalletController } from "./useWalletController";
import { useVenueReturn } from "./useVenueReturn";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Pressable,
  RefreshControl,
  StyleSheet,
  type TextInput,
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
import { swapTheme as color } from "@/features/swap/swap.theme";
import { WalletModeSwitch } from "@/features/wallet/components/WalletModeSwitch";
import { ActionTray } from "@/components/ui/ActionTray";
import { WalletActionPanel } from "@/features/wallet/WalletActionPanel";
import { walletLayout, type WalletEntry } from "./wallet-layout";
import { AppView } from "@/features/wallet/app-view/AppView";
import { ReceivePanel } from "@/features/wallet/components/ReceivePanel";
import { WalletNotConnectedPanel } from "@/features/wallet/components/WalletNotConnectedPanel";
import { SendPanel } from "@/features/wallet/components/SendPanel";
import { MovePanel } from "@/features/wallet/components/MovePanel";
import { balanceCoverage, type PortfolioBalance } from "./value-history";
import { PortfolioOverview, UnpricedHoldings } from "@/features/wallet/components/PortfolioOverview";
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
import type { WalletHoldings } from "@myboon/shared/wallet-summary";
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
  refreshCollateral,
  collateralError = false,
  collateralLoading = false,
  retryCollateral,
  walletRefreshing: externalRefreshing = false,
  onWalletRefresh,
  onConnect,
  dormantNotices,
  prefillMint,
  onPrefillHandled,
  openApp,
  onReturnToMarket,
  onOpenAppHandled,
  hidden = false,
  onToggleHidden = () => {},
  onWalletScroll,
  onCoverChange,
  compactProgress,
  scrollToTopRef,
  onCompactValue,
}: {
  onWalletEntry?: (entry: WalletEntry) => void;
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
  refreshCollateral?: UseWalletSummaryResult["refresh"];
  collateralError?: boolean;
  collateralLoading?: boolean;
  retryCollateral?: () => void;
  walletRefreshing?: boolean;
  onWalletRefresh?: () => void;
  onRetrySource: (id: WalletProtocolId) => void;
  onConnect: () => void;
  dormantNotices?: React.ReactNode;
  /** #807: `prefillMint` route param from the Spot row's Swap button; opens Swap with it. */
  prefillMint?: string;
  onPrefillHandled?: () => void;
  /** #866: `openApp` route param from a market screen's strip; opens that app's view once. */
  openApp?: string;
  onReturnToMarket?: () => boolean;
  onOpenAppHandled?: () => void;
  hidden?: boolean;
  onToggleHidden?: () => void;
  compactProgress?: import("react-native-reanimated").SharedValue<number>;
  onCoverChange?: (covered: boolean) => void;
  onWalletScroll?: (scrolledPastBalance: boolean) => void;
  scrollToTopRef?: React.MutableRefObject<(() => void) | null>;
  onCompactValue?: (value: PortfolioBalance) => void;
}) {
  const reduced = useReducedMotion();
  const gesture = useRef({ time: 0, y: 0, speed: 0 });
  const measuredFit = useRef(0);
  const [expanded, setExpanded] = useState(false);
  const [pull, setPull] = useState(0);
  const dragging = useRef(false);
  const hostHeight = useRef(0);
  const dragOrigin = useRef({ y: 0, id: -1 });
  const [refreshAllowed, setRefreshAllowed] = useState(true);
  const accountScrollRef = useRef<Animated.ScrollView>(null);
  const portfolioScroll = useSharedValue(0);
  const holdingsOffset = useSharedValue(0);
  const aligningHoldings = useSharedValue(false);
  const [viewport, setViewport] = useState(0);
  const [overviewHeight, setOverviewHeight] = useState(0);
  const [contracted, setContracted] = useState(false);
  const [holdingsInView, setHoldingsInView] = useState(false);

  const [compactThreshold, setCompactThreshold] = useState(Infinity);
  const sliderRowRef = useRef<View>(null);
  const amountFieldRef = useRef<TextInput>(null);
  const solanaAddress = chainAddress("solana");
  const [detailEpoch, refreshDetails] = useState(0);
  const [chartRefresh, refreshChart] = useState(0);
  const holdingsRead = useWalletRead<WalletHoldings>(
    `${solanaAddress ?? ""}|${summaryEvm ?? ""}`,
    active && solanaAddress ? "/wallet/holdings?" + new URLSearchParams({ solana: solanaAddress }) : null,
    {
      identity: JSON.stringify([solanaAddress, chainAddress("evm"), summaryEvm, walletSessionKey]),
      active,
      summary: solanaAddress || summaryEvm ? walletSummary.refresh : undefined,
      collateral: !hidden && chains.includes("evm") ? refreshCollateral : undefined,
      chart: () => {
        refreshDetails((n) => n + 1);
        refreshChart((n) => n + 1);
      },
    },
  );
  const walletRefreshing = holdingsRead.manual?.refreshing ?? externalRefreshing;
  const coverage = balanceCoverage(walletTotals.totalUsd, walletSources, holdingsRead.data, {
    summary: portfolioSummary,
    detailError: holdingsRead.error,
  });

  const owner = JSON.stringify([solanaAddress, chainAddress("evm"), walletSessionKey]);
  const account = JSON.stringify([owner, summaryEvm]);
  const scrollToHolding = useCallback((offset: number) => {
    accountScrollRef.current?.scrollTo({ y: Math.max(0, holdingsOffset.value + offset), animated: false });
  }, [holdingsOffset]);
  const controller = useWalletController({
    hidden, offset: () => portfolioScroll.value - holdingsOffset.value, scrollTo: scrollToHolding,
    owner, account, deposit: summaryEvm, active, walletSelected, holdings: holdingsRead.data, amountFieldRef,
    prefillMint, onPrefillHandled, openApp, onOpenAppHandled, onReturnToMarket,
  });
  const {
    id, mode, previewing, app, asset, panel, entry, searching, busy: tradeBusy,
    selectedHolding, profile, gripRef, selectMode, openHolding, openMove, foreground,
  } = controller;
  const layout = walletLayout({ foreground, mode, entry, searching });
  const actionCovered = !!mode || !!app || !!selectedHolding;
  const finishPreview = useRef<ReturnType<typeof controller.beginPreview>>(undefined);
  const measuredMode = useRef(mode);
  useLayoutEffect(() => {
    if (!previewing) {
      finishPreview.current = undefined;
      if (pull) setPull(0);
    }
    if (!mode && !asset && !selectedHolding && expanded) setExpanded(false);
    if (mode && mode !== measuredMode.current) {
      measuredMode.current = mode;
      measuredFit.current = 0;
    }
  }, [previewing, mode, asset, selectedHolding, pull, expanded]);
  useLayoutEffect(() => {
    onWalletEntry?.(layout.homeEntry);
  }, [layout.homeEntry, onWalletEntry]);

  const previewScope = useMemo(() => ({ account, hidden }), [account, hidden]);
  const [savedPreview, setPreview] = useState<{ scope: typeof previewScope; node: ReactNode } | null>(null);
  const savePreview = useCallback((node: ReactNode) => {
    setPreview({ scope: previewScope, node });
  }, [previewScope]);
  const preview = savedPreview?.scope === previewScope ? savedPreview.node : null;
  const setRefreshAtTop = useCallback((atTop: boolean) => setRefreshAllowed(atTop), []);
  const setHoldingsPosition = useCallback((atHoldings: boolean) => {
    setHoldingsInView((current) => (current === atHoldings ? current : atHoldings));
  }, []);
  const onAccountScroll = useAnimatedScrollHandler<{ lastTimestamp?: number }>(
    {
      onScroll: (event, context) => {
        // Android can deliver old momentum after the scroll command has landed.
        // Its uptime timestamp is optional and multiple events can share a tick.
        const timestamp = "timestamp" in event ? event.timestamp : undefined;
        if (typeof timestamp === "number" && Number.isFinite(timestamp)) {
          if (context.lastTimestamp !== undefined && timestamp < context.lastTimestamp) return;
          context.lastTimestamp = timestamp;
        }
        // Ignore queued momentum from the old list until native scroll catches up.
        if (aligningHoldings.value) {
          if (Math.abs(event.contentOffset.y - holdingsOffset.value) > 1) return;
          aligningHoldings.value = false;
        }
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
      aligningHoldings,
      holdingsOffset,
      portfolioScroll,
      onWalletScroll,
      compactThreshold,
      reduced,
      compactProgress,
    ],
  );
  const retryWalletData = useCallback(() => {
    refreshDetails((n) => n + 1);
    walletSummary.retry();
    holdingsRead.retry();
  }, [walletSummary, holdingsRead]);
  const { heading } = profile;
  const { restoreTarget: focus } = controller;
  const restoreTarget = useMemo(() => ({
    get current() {
      return focus(heading);
    },
  }), [focus, heading]);
  // Header and accessibility actions can scroll without a touch or drag.
  const releaseAnchor = profile.release;
  const jumpTo = useCallback((y: number) => {
    releaseAnchor();
    aligningHoldings.value = false;
    accountScrollRef.current?.scrollTo({ y, animated: !reduced });
  }, [releaseAnchor, aligningHoldings, reduced]);
  const toggleHoldingsView = useCallback(() => {
    const nextIsHoldings = !holdingsInView;
    setHoldingsInView(nextIsHoldings);
    jumpTo(nextIsHoldings ? holdingsOffset.value : 0);
  }, [holdingsInView, holdingsOffset, jumpTo]);
  const holdingsPanel = useHoldings({
    detailEpoch,
    profile: {
      ...profile,
      release: () => {
        profile.release();
        venueReturn.release();
      },
      open: (...args) => {
        if (controller.current()) profile.open(...args);
      },
    },
    active,
    viewport,
    scroll: portfolioScroll,
    headingTop: holdingsOffset,
    isCurrent: () => controller.current() && !controller.routePending && !actionCovered && !asset,
    onLensChange: () => {
      const top = holdingsOffset.value;
      if (top <= 0 || portfolioScroll.value < top - 1) return;
      // A second switch may already see the optimistic offset. Only the
      // native scroll event can confirm the first correction has arrived.
      if (Math.abs(portfolioScroll.value - top) > 1) aligningHoldings.value = true;
      portfolioScroll.value = top;
      scrollToHolding(0);
    },
    revealRow: (y) => jumpTo(holdingsOffset.value + y),
    reset: controller.replaced || profile.abandoned || (!active && !tradeBusy && !profile.preserve),
    ordersOpen: controller.surface.kind === "app" && controller.surface.polymarketTab === "orders",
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
    onSelectApp: (app, tab, link) => { venueReturn.open(app, tab, link); },
    onLiquidity: (link, push) => venueReturn.openLiquidity(link, push),
    onCashMove: (move, link) => venueReturn.openCashMove(move, link),
    onOpenMove: openMove,
    onToggle: () => {
      venueReturn.release();
      toggleHoldingsView();
    },
    onToken: openHolding,
    assetActions: {
      solanaConnected,
      selection: asset,
      select: controller.selectAsset,
      active: foreground && !actionCovered && !controller.routePending,
      owner,
      swap: controller.openSwap,
      move: controller.moveHolding,
      transfer: selectMode,
      openLiquidity: (push) => {
        if (asset && controller.currentFrame()) profile.openLiquidity(push);
      },
    },
    renderTokens: (items, open, allocation) => (
      <HeldTokens
        rememberTarget={controller.rememberRow}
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
  const { assetTray, cancelReveal } = holdingsPanel;
  const venueReturn = useVenueReturn({
    controller, venue: holdingsPanel.venue,
    liquidityExpanded: holdingsPanel.liquidityExpanded,
    isPending: () => walletRefreshing || holdingsPanel.isVenueLoading(),
    scroll: portfolioScroll, heading: holdingsOffset, viewport,
    scrollTo: (y) => accountScrollRef.current?.scrollTo({ y, animated: false }),
  });
  const covered = actionCovered || !!assetTray;
  const releaseVenue = venueReturn.release;
  const releaseScroll = (beginDrag: boolean) => {
    if (!controller.currentFrame() || covered) return;
    releaseVenue();
    releaseAnchor();
    if (beginDrag) aligningHoldings.value = false;
    cancelReveal();
  };
  useLayoutEffect(() => () => {
    aligningHoldings.value = false;
    cancelReveal();
  }, [account, foreground, id, covered, aligningHoldings, cancelReveal]);
  // Profile can cover Wallet during a resize. Record the new geometry for
  // return, but reject layout callbacks captured by an earlier render.
  const layoutFrame = useRef<typeof controller | null>(null);
  useLayoutEffect(() => {
    layoutFrame.current = controller;
    return () => { layoutFrame.current = null; };
  }, [controller]);
  // A short destination can only reach a taller heading after the minimum
  // content height has been committed. Never follow ordinary row updates.
  useLayoutEffect(() => {
    if (aligningHoldings.value) scrollToHolding(0);
  }, [overviewHeight, viewport, aligningHoldings, scrollToHolding]);
  const assetBack = assetTray?.back ?? assetTray?.dismiss;
  const token = selectedHolding ?? assetTray?.chart?.item;
  const [marketNote, setMarketNote] = useState<string | null>(null);
  const chart = token && tokenInstrument(token.mint, token.kind === "native") ? token : null;
  const icons = chart ? portfolioSummary?.apps.spot.summary?.tokens.filter((t) => t.mint === chart.mint) : null;
  const actions = selectedHolding ? walletActions(selectedHolding, holdingsRead.data?.items ?? []) : [];
  const spotLocked = holdingsPanel.spotLocked || !solanaConnected || !solanaAddress ||
    portfolioSummary?.solana !== solanaAddress || !actions.length;
  const tokenFooter = actions.length ? (
    <MemoModeSwitch
      mode={null}
      actions={actions}
      locked={spotLocked || tradeBusy}
      onSelect={(action) => {
        if (!selectedHolding || !actions.includes(action) || spotLocked || !controller.current()) return;
        if (action === "swap") controller.openSwap(selectedHolding.mint);
        else if (action === "move") controller.moveHolding(selectedHolding);
        else selectMode(action);
      }}
    />
  ) : null;
  useWalletBack(foreground, () => controller.dismiss(assetBack, true));
  useEffect(() => {
    onCoverChange?.(covered);
  }, [onCoverChange, covered]);
  const showSolana = solanaConnected && chains.includes("solana");
  useEffect(() => {
    if (!scrollToTopRef) return;
    scrollToTopRef.current = !foreground || covered ? null : () => {
      if (!controller.current()) return;
      releaseVenue();
      cancelReveal();
      jumpTo(0);
    };
    return () => {
      scrollToTopRef.current = null;
    };
  }, [scrollToTopRef, foreground, controller, covered, jumpTo, cancelReveal, releaseVenue]);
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
          innerViewRef={venueReturn.content}
          onTouchStart={() => releaseScroll(false)}
          onScrollBeginDrag={() => releaseScroll(true)}
          onContentSizeChange={(_, height) => {
            if (layoutFrame.current !== controller) return;
            venueReturn.layout("height", height);
            profile.restore();
          }}
          style={styles.panelScroll}
          onLayout={(e) => {
            if (layoutFrame.current === controller) setViewport(e.nativeEvent.layout.height);
          }}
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
                if (!controller.currentFrame()) return;
                if (!covered) releaseVenue();
                profile.abandonOpening();
                if (holdingsRead.manual) holdingsRead.manual.pull();
                else onWalletRefresh?.();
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
            coverage={coverage}
            scroll={portfolioScroll}
            legacyFunded={legacyFunded}
            resolving={resolving}
            walletSources={walletSources}
            summaryLoading={walletSummary.loading}
            holdings={holdingsRead}
            refreshKey={chartRefresh}
            holdingsRefreshManaged={!!holdingsRead.manual}
            clearPin={holdingsPanel.clearPin}
            onPreviewChange={savePreview}
            onCompactValue={onCompactValue}
            onMainBalanceBottom={setCompactThreshold}
          />
          <View
            aria-hidden={covered}
            importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
            onLayout={(event) => {
              if (layoutFrame.current !== controller) return;
              venueReturn.layout("header", event.nativeEvent.layout.height);
              const old = holdingsOffset.value;
              const next = event.nativeEvent.layout.y;
              if (aligningHoldings.value) {
                portfolioScroll.value = next;
              } else if (foreground && !venueReturn.restoringPosition() && old > 0 && old !== next && portfolioScroll.value >= old - 1) {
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
            {!hidden && coverage.hasUnpriced && <UnpricedHoldings coverage={coverage} />}
          </View>
          {chainAddress("solana") ? (
            <Pressable
              accessibilityRole="button"
              style={{ paddingVertical: 14 }}
              onPress={() => controller.openApp("pacifica")}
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
          {!hidden && chains.includes("evm") && collateralError && retryCollateral && (
            <View style={styles.disconnected}>
              <Text style={styles.description} accessibilityLiveRegion="polite">
                {chainBalance("evm") === null ? "Polymarket balance unavailable" : "Polymarket balance stale"}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Retry Polymarket balance"
                accessibilityState={{ disabled: collateralLoading, busy: collateralLoading }}
                disabled={collateralLoading}
                onPress={retryCollateral}
                style={styles.connect}
              >
                <Text style={styles.connectLabel}>{collateralLoading ? "Refreshing…" : "Retry"}</Text>
              </Pressable>
            </View>
          )}
        </Animated.ScrollView>
      </View>
      <View
        collapsable={false}
        style={[styles.actionDock, !active && styles.actionDockInactive, covered && { opacity: 0 }]}
        pointerEvents={foreground && (previewing || !covered) ? "auto" : "none"}
        accessibilityElementsHidden={covered || !foreground}
        importantForAccessibility={covered || !foreground ? "no-hide-descendants" : "auto"}
      >
        <Pressable
          ref={gripRef}
          accessibilityRole="button"
          accessibilityLabel="Expand wallet actions"
          disabled={tradeBusy}
          onPress={() => {
            if (!dragging.current) selectMode(controller.lastMode);
            dragging.current = false;
          }}
          onTouchStart={(e) => {
            if (!controller.current()) return;
            dragging.current = false;
            controller.rememberTarget(gripRef.current);
            gesture.current = { time: e.nativeEvent.timestamp, y: e.nativeEvent.pageY, speed: 0 };
            dragOrigin.current = { y: e.nativeEvent.pageY, id };
          }}
          onTouchMove={(e) => {
            if (id !== dragOrigin.current.id && !(previewing && controller.current())) return;
            const dy = dragOrigin.current.y - e.nativeEvent.pageY;
            const { pageY: y, timestamp: time } = e.nativeEvent;
            gesture.current = {
              time,
              y,
              speed: (gesture.current.y - y) / Math.max(8, time - gesture.current.time),
            };
            if (Math.abs(dy) > 5) dragging.current = true;
            if (dy > 5 && !finishPreview.current) finishPreview.current = controller.beginPreview();
            if (finishPreview.current)
              setPull(Math.min(Math.max(0, hostHeight.current - 104), Math.max(0, dy)));
          }}
          onTouchEnd={(e) => {
            if (id !== dragOrigin.current.id && !(previewing && controller.current())) return;
            const dy = dragOrigin.current.y - e.nativeEvent.pageY;
            const velocity = e.nativeEvent.timestamp - gesture.current.time < 80 ? gesture.current.speed : 0;
            const projected = 105 + dy + Math.max(-1, Math.min(1, velocity)) * 120;
            const fit = Math.min(hostHeight.current, measuredFit.current || hostHeight.current * 0.65);
            const commit = projected > (105 + fit) / 2;
            if (finishPreview.current?.(commit) && commit)
              setExpanded(projected > (hostHeight.current + fit) / 2);
            finishPreview.current = undefined;
          }}
          onTouchCancel={() => {
            if (id !== dragOrigin.current.id && !(previewing && controller.current())) return;
            dragging.current = true;
            finishPreview.current?.(false);
            finishPreview.current = undefined;
          }}
          style={{ opacity: pull ? 0 : 1, height: 30, alignItems: "center", justifyContent: "center" }}
        >
          <View style={{ width: 48, height: 5, borderRadius: 4, backgroundColor: "#6B95A1" }} />
        </Pressable>

        <MemoModeSwitch rememberTarget={controller.rememberTarget} mode={mode} locked={tradeBusy || previewing} onSelect={selectMode} />
      </View>
      <ActionTray
        backHandledByParent
        selectionId={id}
        walletDock={
          assetTray || selectedHolding ? {
            expanded,
            setExpanded,
            market: !!chart,
            onBack: assetBack ?? controller.pop,
          } : mode
            ? {
                expanded,
                setExpanded,
                amountForm: mode === "send" || mode === "move",
                pulledHeight: previewing ? 105 + pull : undefined,
                measuredFit,
              }
            : undefined
        }
        restoreFocusRef={restoreTarget}
        swap={mode === "swap"}
        foreground={foreground}
        {...layout.tray}
        dismissEntry={controller.dismissEntry}
        visible={(mode !== null || selectedHolding !== null || !!assetTray) && (active || tradeBusy)}
        title={
          assetTray ? assetTray.title : mode ? `${mode[0].toUpperCase()}${mode.slice(1)}` : (selectedHolding ? tokenName(selectedHolding) : "Wallet actions")
        }
        onDismiss={() => controller.dismiss(assetTray?.dismiss)}
        locked={tradeBusy && !controller.picker}
        keyboardHandledByParent
        above={
          chart ? (
            <TokenChart
              key={chart.assetKey}
              adaptive
              detail={chart}
              onOverflow={setMarketNote}
              address={chart.mint}
              native={chart.kind === "native"}
              symbol={tokenName(chart)}
              logoURI={icons?.length === 1 ? icons[0].iconUrl : null}
            />
          ) : assetTray ? (
            assetTray.direct ? null : preview
          ) : mode === "swap" ? (
            controller.chart ? (
              <TokenChart adaptive {...controller.chart} />
            ) : null
          ) : mode ? (
            preview
          ) : null
        }
        footer={
          assetTray ? assetTray.footer : selectedHolding ? tokenFooter : !layout.showActions ? undefined : (
            <MemoModeSwitch mode={mode} locked={tradeBusy} onSelect={selectMode} />
          )
        }
      >
        {chart && marketNote && <Text selectable style={{ color: color.text, paddingTop: 8 }}>{marketNote}</Text>}
        {assetTray ? assetTray.body : selectedHolding && mode === null ? (
          <>
            {spotLocked && !holdingsRead.loading && !holdingsRead.error && (
              <View style={{ paddingTop: 8 }}>
                <Text accessibilityLiveRegion="polite" style={{ color: color.dim }}>
                  {holdingsPanel.spotRefreshing ? "Refreshing Wallet…" : "Wallet balance stale or unavailable"}
                </Text>
                {!holdingsPanel.spotRefreshing && (
                  <Pressable accessibilityRole="button" onPress={retryWalletData} style={{ paddingVertical: 12 }}>
                    <Text style={{ color: color.gold }}>Retry sources</Text>
                  </Pressable>
                )}
              </View>
            )}
            <WalletPosition
              inTray
              solana={solanaAddress}
              mint={selectedHolding.mint}
              assetKey={selectedHolding.assetKey}
              onSelectHolding={openHolding}
              displayValues={holdingsPanel.spotValues}
              holdings={holdingsRead.data ?? null}
              holdingsLoading={holdingsRead.loading}
              holdingsError={holdingsRead.error ?? null}
              retry={retryWalletData}
              hidden={hidden}
              busy={tradeBusy}
            />
          </>
        ) : !solanaConnected && chains.length === 0 ? (
          <WalletNotConnectedPanel onConnect={onConnect} />
        ) : mode === "send" ? (
          <SendPanel
            key={id}
            hidden={hidden}
            active={active}
            amountFieldRef={amountFieldRef}
            onEntryChange={panel.onEntryChange}
            solanaAddress={chainAddress("solana")}
            evmAddress={summaryEvm}
            onBusyChange={panel.onBusyChange}
          />
        ) : mode === "receive" ? (
          <ReceivePanel
            key={id}
            foreground={foreground && !previewing && !controller.routePending}
            isCurrent={controller.current}
            solanaAddress={chainAddress("solana")}
            evmAddress={chainAddress("evm")}
            chains={chains}
          />
        ) : mode === "move" ? (
          <MovePanel
            key={id}
            active={active}
            hidden={hidden}
            onEntryChange={panel.onEntryChange}
            onPickerDismiss={panel.onPickerDismiss}
            solanaAddress={chainAddress("solana")}
            evmAddress={summaryEvm}
            onConnect={onConnect}
            onBusyChange={panel.onBusyChange}
            prefill={controller.movePrefill}
            holdings={holdingsRead.data ?? null}
            holdingsLoading={holdingsRead.loading}
            holdingsError={holdingsRead.error ?? null}
            holdingsRetry={holdingsRead.retry}
            sliderRowRef={sliderRowRef}
            amountFieldRef={amountFieldRef}
          />
        ) : (
          <MemoActionPanel
            key={id}
            hidden={hidden}
            active={active}
            controllerActive={active}
            surfaceKey={`${surfaceVersion}`}
            onBusyChange={panel.onBusyChange}
            onPickerDismiss={panel.onPickerDismiss}
            onChartTokenChange={panel.onChartTokenChange}
            searching={layout.tray.searching}
            onSearchChange={panel.onSearchChange}
            onAmountEntryChange={panel.onAmountEntryChange}
            swapPrefill={controller.swapPrefill}
            sliderRowRef={sliderRowRef}
            amountFieldRef={amountFieldRef}
          />
        )}
      </ActionTray>
      {app && active ? (
        <AppView
          key={app === "polymarket" ? id : undefined}
          app={app}
          polymarketTab={controller.polymarketTab}
          onPolymarketTab={controller.onPolymarketTab}
          fromMarket={controller.fromMarket}
          solana={chainAddress("solana")}
          evm={summaryEvm}
          onBack={controller.pop}
          onShowBalances={balanceRevealFor(controller.current)}
          onSwapFromSpot={controller.openSwap}
          onOpenMove={openMove}
          holdings={holdingsRead.data ?? null}
          holdingsLoading={holdingsRead.loading}
          hidden={hidden}
          walletSummary={walletSummary.summary}
          walletSummaryLoading={walletSummary.loading}
          walletSummaryError={walletSummary.error}
          retryWalletSummary={retryWalletData}
          selectedSpotMint={controller.token?.mint}
          selectedSpotAssetKey={controller.spotAssetKey}
          onOpenSpotMint={controller.openSpotMint}
          onSelectSpotHolding={openHolding}
          onCloseSpotToken={controller.pop}
          onMoveFromSpot={controller.moveHolding}
          onSendFromSpot={() => selectMode("send")}
          onReceiveFromSpot={() => selectMode("receive")}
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
