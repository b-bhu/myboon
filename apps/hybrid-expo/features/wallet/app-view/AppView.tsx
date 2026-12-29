import { PacificaExit, usePacificaExitRequest } from './PacificaExit';
/**
 * Wallet app view shell (issue #771, design wallet.html "App view").
 *
 * The shell mounts over the Portfolio panel when an app is selected: a back
 * control that returns to the Portfolio list and the app's title. The app
 * view header (back control + title) sits over the app's content: the top
 * block, then — for Meteora since #1155, no tab row — the Positions body
 * (MeteoraPositionsTab) directly under the strip, dimmed while the summary
 * is stale (#942); for the perps apps the shared Positions | Orders |
 * History tab row with its bodies. The Portfolio rows dispatch `select`
 * (#856, #857, #774): Meteora
 * (#852) and Phoenix (#848) scroll inside the shell's ScrollView; Polymarket
 * (#774) mounts PolymarketAppView, which scrolls on its own, so the shell
 * must not wrap it in a second ScrollView.
 *
 * Generic by app id: today's ids are the Wallet protocol ids
 * (`WalletProtocolId`), and an unknown id falls back to the raw id for the
 * title so a future app cannot crash the shell.
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { focusOrigin } from '@/features/perps/profile/launcher';
import { swapTheme as color } from '@/features/swap/swap.theme';
import {
  PortfolioTabBar,
  PortfolioTabBody,
  type PortfolioTabKey,
  type VenuePortfolioScreenTab,
} from '@/features/portfolio/VenuePortfolioScreen';
import { useWalletSummary } from '@/features/wallet/useWalletSummary';
import type { MovePrefill } from '@/features/wallet/move-prefill';
import { MeteoraAppTop } from './MeteoraAppTop';
import { MeteoraMark } from './MeteoraMark';
import { RecentPositions } from './MeteoraPerformance';
import { MeteoraPositionsTab } from './MeteoraPositionsTab';
import { PhoenixAppTop } from './PhoenixAppTop';
import { PhoenixOrdersTab } from './PhoenixOrdersTab';
import { PhoenixPositionsTab } from './PhoenixPositionsTab';
import { PolymarketAppView } from './PolymarketAppView';
import { SpotTokenList } from './SpotTokenList';
import { appIsStale, type AppViewApp } from './app-stale';
import { createPerpRefresher, type PerpRefresher } from './perp-refresh';
import { appViewOwnsSummary, tabBodyOpacity } from './tab-body-dim';
import { usePhoenixCancel } from './usePhoenixCancel';
import { usePhoenixOrders } from './usePhoenixOrders';
import { useMeteoraPositions } from './useMeteoraPositions';
import { usePerpPositions } from './usePerpPositions';
import type { Holding, WalletHoldings, WalletPerpPositionDetail, WalletSummary } from '@myboon/shared/wallet-summary';
import { WalletPosition } from './WalletPosition';

/** Display titles for the known Wallet apps; unknown ids fall back to the id. */
const APP_TITLES: Readonly<Record<string, string>> = {
  polymarket: 'Polymarket',
  phoenix: 'Phoenix',
  pacifica: 'Pacifica',
  meteora: 'Meteora',
  spot: 'Spot',
};

export function appViewTitle(app: string): string {
  return APP_TITLES[app] ?? app;
}

/**
 * The Phoenix tab record (#849). Same shape as the Meteora record the shared
 * body served before #1155: the Positions
 * rows are stubs for the badge count only; the Orders body is
 * PhoenixOrdersTab (#850) and History (#869) shows its note.
 */
function phoenixTabs(positions: WalletPerpPositionDetail[] | null): Record<PortfolioTabKey, VenuePortfolioScreenTab> {
  const stubRows = (positions ?? []).map((position, index) => ({
    key: `phoenix-position-${index}`,
    title: position.symbol,
    value: '',
  }));
  return {
    positions: {
      status: positions === null ? 'loading' : 'ready',
      sections: [{ key: 'phoenix-positions', rows: stubRows }],
    },
    orders: {
      status: 'ready',
      sections: [],
      empty: { title: 'No orders here', message: 'Not shown for this app yet.' },
    },
    history: {
      status: 'ready',
      sections: [],
      empty: { title: 'No history', message: 'Not shown for this app yet.' },
    },
  };
}

export const AppView = memo(function AppView({
  app,
  polymarketTab,
  onPolymarketTab,
  fromMarket,
  solana,
  evm,
  onBack,
  onShowBalances,
  onSwapFromSpot,
  onOpenMove,
  holdings,
  holdingsLoading = false,
  hidden = false,
  selectedSpotMint,
  selectedSpotAssetKey,
  onOpenSpotMint,
  onSelectSpotHolding,
  onCloseSpotToken,
  onMoveFromSpot,
  onSendFromSpot,
  onReceiveFromSpot,
  tradeBusy = false,
  walletSummary,
  walletSummaryLoading = false,
  walletSummaryError,
  retryWalletSummary,
  style,
}: {
  /** The selected app id; titles resolve from it so callers stay generic. */
  app: string;
  polymarketTab?: PortfolioTabKey;
  onPolymarketTab?: (tab: PortfolioTabKey) => void;
  fromMarket?: boolean;
  /** Wallet addresses for the app's summary call (#852). */
  solana: string | null;
  evm: string | null;
  /** Back to the Portfolio list (#771). */
  onBack: () => void;
  onShowBalances: () => void;
  /** Spot token row's Swap (#844): fills the Swap pay card and selects Swap (#906). */
  onSwapFromSpot?: (mint: string) => void;
  /** #1065: the Polymarket strip's Deposit/Withdraw hand Move a prefill
   *  (`{ to: 'polymarket' }` / `{ from: 'polymarket' }`); the Wallet closes
   *  the app view and opens Move with it. */
  onOpenMove?: (prefill: MovePrefill) => void;
  /** One Home-owned holdings result, shared with the expanded Solana slot. */
  holdings?: WalletHoldings | null;
  holdingsLoading?: boolean;
  hidden?: boolean;
  selectedSpotMint?: string | null;
  selectedSpotAssetKey?: string | null;
  onOpenSpotMint?: (mint: string) => void;
  onSelectSpotHolding?: (item: Holding) => void;
  onCloseSpotToken?: () => void;
  onMoveFromSpot?: (holding: Holding) => void;
  onSendFromSpot?: () => void;
  onReceiveFromSpot?: () => void;
  tradeBusy?: boolean;
  walletSummary?: WalletSummary | null;
  walletSummaryLoading?: boolean;
  walletSummaryError?: string | null;
  retryWalletSummary?: () => void;
  /** Positioning from the mount point — the shell overlays the Portfolio. */
  style?: StyleProp<ViewStyle>;
}) {
  const [activeTab, setActiveTab] = useState<PortfolioTabKey>('positions');
  // Spot masks individual values. Other venue bodies contain private actions,
  // so keep both their readers and their entire native trees out of view.
  const masked = hidden && app !== 'spot';
  const pacificaRequest = usePacificaExitRequest(solana);
  const heading = useRef<View>(null);
  const maskedApp = useRef<string | null>(null);
  useLayoutEffect(() => {
    const revealed = !masked && maskedApp.current === app;
    maskedApp.current = masked ? app : null;
    if (!revealed) return;
    const frame = requestAnimationFrame(() => focusOrigin(heading.current));
    return () => cancelAnimationFrame(frame);
  }, [app, masked]);

  // #942: one summary call for the whole app-view tree — Phoenix, Pacifica
  // and Meteora — passed down as `summaryState` so the top block and the
  // pools share one state. Addresses are null for any other app, so no call
  // (the gate's shape, like the Meteora one before).
  const isMeteora = !masked && app === 'meteora';
  const ownsSummary = !masked && appViewOwnsSummary(app);
  const summaryState = useWalletSummary(ownsSummary ? solana : null, ownsSummary ? evm : null);

  // The Meteora positions' data (#901): the pools come from the same
  // summary slot, and the positions hook stays its own call.
  const { positions, loading, error, retry, hasMore } = useMeteoraPositions(isMeteora ? solana : null);
  const pools = useMemo(
    () => summaryState.summary?.apps.meteora.summary?.pools ?? [],
    [summaryState.summary],
  );

  // #1017: after the Manage sheet reports a confirmed change, both data
  // sources reload together — the positions list from the positions hook,
  // and the one summary call (#942) whose pools feed MeteoraAppTop and each
  // card's value. The held summary stays on screen while it reloads and a
  // failed reload keeps the existing stale handling. `retry` stays for the
  // positions error branch, which reloads the positions only.
  const summaryRetry = summaryState.retry;
  const onChanged = useCallback(() => {
    retry();
    summaryRetry();
  }, [retry, summaryRetry]);

  // The stale rule (#864) drives the tab body's dim (#942). The cast is
  // guarded by ownsSummary — the three owned apps are all AppViewApp.
  const stale =
    ownsSummary && appIsStale(summaryState.summary, summaryState.error, app as AppViewApp);

  // The Phoenix tabs' data (#849): gated to the phoenix view like Meteora's.
  const isPhoenix = !masked && app === 'phoenix';
  const perpVenue = 'phoenix';
  const perp = usePerpPositions(perpVenue, isPhoenix ? solana : null);
  const phoenixOrders = usePhoenixOrders(isPhoenix ? solana : null);
  const phoenixTabRecord = useMemo(() => phoenixTabs(perp.positions), [perp.positions]);

  // #1010: after a Phoenix TP/SL edit or cancel, one refresh action refreshes
  // both tabs' data — perp.retry and phoenixOrders.retry right away, once
  // more after PERP_REFRESH_DELAY_MS (the same delay phoenix.execution.ts
  // gives the market screen after a sent transaction, refreshAfterMs: 1500).
  // The refresher is built once and reads the latest retry functions through
  // refs: rebuilding it per render would let the immediate refetch's own
  // re-render dispose the delayed call it just scheduled. Pacifica never
  // reaches refreshPerp (no TP/SL sheet, #857) and a phoenixOrders.retry()
  // call there is harmless anyway: its address is null, so it makes no call.
  const perpRetryRef = useRef(perp.retry);
  perpRetryRef.current = perp.retry;
  const ordersRetryRef = useRef(phoenixOrders.retry);
  ordersRetryRef.current = phoenixOrders.retry;
  const perpRefresherRef = useRef<PerpRefresher | null>(null);
  if (perpRefresherRef.current === null) {
    perpRefresherRef.current = createPerpRefresher([
      () => perpRetryRef.current(),
      () => ordersRetryRef.current(),
    ]);
  }
  // One pending delayed call at most; it never fires after the view unmounts.
  useEffect(() => {
    const refresher = perpRefresherRef.current;
    return () => refresher?.dispose();
  }, []);
  const refreshPerp = useCallback(() => perpRefresherRef.current?.run(), []);

  // #1010: the cancel flow moved up from the Orders tab so `cancellingId` and
  // its one-send-at-a-time ref survive tab switches (AppView unmounts a tab
  // body when another tab is selected); a sent cancel refreshes both tabs'
  // data through refreshPerp. The Orders tab keeps rendering the state.
  const { cancel, cancellingId, cancelError } = usePhoenixCancel(refreshPerp);

  return (
    <View style={[styles.shell, style]}>
      <View style={styles.header}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel={fromMarket ? 'Back to markets' : 'Back to Portfolio'}
          hitSlop={8}
          style={styles.back}
        >
          <MaterialIcons name="arrow-back" size={24} color={color.text} />
        </Pressable>
        <View ref={heading} accessible accessibilityRole="header" accessibilityLabel={appViewTitle(app)} style={styles.heading}>
          {app === 'meteora' && <MeteoraMark />}
          <Text style={styles.title}>{appViewTitle(app)}</Text>
        </View>
      </View>
      {/* #1155: the Meteora view has no Positions | Orders | History tab
          row — the MeteoraMark title above and the Positions body directly
          under the strip. Phoenix (#848) keeps its top block in this
          scroll; Polymarket (#774) mounts below with its own scroll
          instead. #774 passes the same solana/evm the shell received. */}
      {masked ? (
        <ScrollView contentContainerStyle={styles.masked}>
          <Text style={styles.note}>Balances hidden</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Show balances"
            accessibilityHint="Also shows balances in Wallet and Phoenix Profile"
            onPress={onShowBalances}
            style={styles.reveal}
          >
            <MaterialIcons name="visibility-off" size={22} color={color.dim} />
            <Text style={styles.link}>Show balances</Text>
          </Pressable>
        </ScrollView>
      ) : isMeteora ? (
        <ScrollView
          style={styles.meteoraScroll}
          contentContainerStyle={styles.meteoraContent}
          showsVerticalScrollIndicator={false}
        >
          <MeteoraAppTop summaryState={summaryState} />
          {/* #942: the body under the strip dims while the summary is
              stale. */}
          <View style={{ opacity: tabBodyOpacity(stale) }}>
            <MeteoraPositionsTab
              key={solana}
              walletAddress={solana}
              hasMore={hasMore}
              stale={stale}
              positions={positions}
              loading={loading}
              error={error}
              retry={retry}
              onChanged={onChanged}
              pools={pools}
            />
          </View>
          {solana && <RecentPositions key={solana} wallet={solana} />}
        </ScrollView>
      ) : app === 'pacifica' ? (
        <PacificaExit key={solana} owner={solana} onOpenMove={onOpenMove} request={pacificaRequest} />
      ) : isPhoenix ? (
        <ScrollView
          style={styles.meteoraScroll}
          contentContainerStyle={styles.meteoraContent}
          showsVerticalScrollIndicator={false}
        >
          <PhoenixAppTop summaryState={summaryState} venue={perpVenue} />
          <PortfolioTabBar tabs={phoenixTabRecord} activeTab={activeTab} onChange={setActiveTab} />
          {/* #942: the body below the tab row dims while the summary is
              stale; the tab row itself stays full strength and tappable. */}
          <View style={{ opacity: tabBodyOpacity(stale) }}>
            {activeTab === 'positions' ? (
              <PhoenixPositionsTab
                positions={perp.positions}
                loading={perp.loading}
                error={perp.error}
                retry={perp.retry}
                onUpdated={refreshPerp}
                venue={perpVenue}
              />
            ) : activeTab === 'orders' && isPhoenix ? (
              <PhoenixOrdersTab
                orders={phoenixOrders.orders}
                loading={phoenixOrders.loading}
                error={phoenixOrders.error}
                retry={phoenixOrders.retry}
                cancel={cancel}
                cancellingId={cancellingId}
                cancelError={cancelError}
              />
            ) : (
              <PortfolioTabBody tabKey={activeTab} tab={phoenixTabRecord[activeTab]} />
            )}
          </View>
        </ScrollView>
      ) : app === 'polymarket' ? (
        // #774: PolymarketAppView owns its ScrollView (top block, strip and
        // tabs scroll together), so it is not wrapped here. The shell's back
        // control and title above stay as they are.
        <PolymarketAppView initialTab={polymarketTab} onTabChange={onPolymarketTab} solana={solana} evm={evm} onOpenMove={onOpenMove} />
      ) : app === 'spot' && onSwapFromSpot ? (
        <View style={{ flex: 1 }}>
          <SpotTokenList
            hidden={hidden}
            summary={walletSummary ?? null}
            loading={walletSummaryLoading}
            error={walletSummaryError}
            retry={retryWalletSummary}
            onSwap={onSwapFromSpot}
            onOpenToken={onOpenSpotMint}
          />
          {selectedSpotMint ? (
            <WalletPosition
              style={styles.spotDetail}
              solana={solana}
              mint={selectedSpotMint}
              assetKey={selectedSpotAssetKey ?? undefined}
              onSelectHolding={onSelectSpotHolding}
              holdings={holdings}
              holdingsLoading={holdingsLoading}
              hidden={hidden}
              busy={tradeBusy}
              onClose={onCloseSpotToken}
              onSwap={onSwapFromSpot}
              onMove={onMoveFromSpot}
              onSend={onSendFromSpot}
              onReceive={onReceiveFromSpot}
            />
          ) : null}
        </View>

      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  // Fills the surface the mount point gives it; the Wallet shell passes an
  // absolute fill over the Portfolio panel.
  shell: {
    flex: 1,
    backgroundColor: color.navy,
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  back: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, color: color.text, fontSize: 20, fontWeight: '600' },
  // Mock `.hdr h1` for Meteora (#1155): 16px mark inline with the title text,
  // 8px gap — the row takes the title's flex inside the header.
  heading: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  masked: { paddingVertical: 16, gap: 8 },
  note: { color: color.dim, fontSize: 15 },
  reveal: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  link: { flexShrink: 1, color: color.gold, fontSize: 15, fontWeight: '600' },
  // The Meteora tabs scroll under the fixed header; the shell's horizontal
  // padding applies, and the content stacks with the Polymarket view's gap.
  meteoraScroll: { flex: 1 },
  meteoraContent: { gap: 12, paddingBottom: 40 },
  spotDetail: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: color.navy },
});
