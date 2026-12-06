/**
 * Wallet app view shell (issue #771, design wallet.html "App view").
 *
 * The shell mounts over the Portfolio panel when an app is selected: a back
 * control that returns to the Portfolio list and the app's title. The app
 * view header (back control + title) sits over the app's content: the top
 * block, then the shared Positions | Orders | History tab row with its
 * bodies. The Portfolio rows dispatch `select` (#856, #857, #774): Meteora
 * (#852) and Phoenix (#848) scroll inside the shell's ScrollView; Polymarket
 * (#774) mounts PolymarketAppView, which scrolls on its own, so the shell
 * must not wrap it in a second ScrollView.
 *
 * Generic by app id: today's ids are the Wallet protocol ids
 * (`WalletProtocolId`), and an unknown id falls back to the raw id for the
 * title so a future app cannot crash the shell.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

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
import type { WalletMeteoraPosition, WalletPerpPositionDetail } from '@myboon/shared/wallet-summary';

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
 * The Meteora tab record (#902). Orders and History render through the
 * shared body with the issue's copy. The Positions rows are stubs for the
 * tab badge count (the number of loaded positions) only — the Positions tab
 * body is MeteoraPositionsTab, so they never reach PortfolioRowView.
 */
function meteoraTabs(positions: WalletMeteoraPosition[] | null): Record<PortfolioTabKey, VenuePortfolioScreenTab> {
  const stubRows = (positions ?? []).map((position, index) => ({
    key: `meteora-position-${index}`,
    title: position.poolName,
    value: '',
  }));
  return {
    positions: {
      status: positions === null ? 'loading' : 'ready',
      sections: [{ key: 'meteora-positions', rows: stubRows }],
    },
    orders: {
      status: 'ready',
      sections: [],
      empty: { title: 'No orders here', message: 'Liquidity positions do not use orders.' },
    },
    history: {
      status: 'ready',
      sections: [],
      empty: { title: 'No history', message: 'Not shown for this app yet.' },
    },
  };
}

/**
 * The Phoenix tab record (#849). Same shape as meteoraTabs: the Positions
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
  solana,
  evm,
  onBack,
  onSwapFromSpot,
  onOpenMove,
  style,
}: {
  /** The selected app id; titles resolve from it so callers stay generic. */
  app: string;
  /** Wallet addresses for the app's summary call (#852). */
  solana: string | null;
  evm: string | null;
  /** Back to the Portfolio list (#771). */
  onBack: () => void;
  /** Spot token row's Swap (#844): fills the Swap pay card and selects Swap (#906). */
  onSwapFromSpot?: (mint: string) => void;
  /** #1065: the Polymarket strip's Deposit/Withdraw hand Move a prefill
   *  (`{ to: 'polymarket' }` / `{ from: 'polymarket' }`); the Wallet closes
   *  the app view and opens Move with it. */
  onOpenMove?: (prefill: MovePrefill) => void;
  /** Positioning from the mount point — the shell overlays the Portfolio. */
  style?: StyleProp<ViewStyle>;
}) {
  const [activeTab, setActiveTab] = useState<PortfolioTabKey>('positions');

  // #942: one summary call for the whole app-view tree — Phoenix, Pacifica
  // and Meteora — passed down as `summaryState` so the top block and the
  // pools share one state. Addresses are null for any other app, so no call
  // (the gate's shape, like the Meteora one before).
  const isMeteora = app === 'meteora';
  const ownsSummary = appViewOwnsSummary(app);
  const summaryState = useWalletSummary(ownsSummary ? solana : null, ownsSummary ? evm : null);

  // The Meteora tabs' data (#902): the pools come from the same summary, and
  // the positions hook (#901) stays its own call.
  const { positions, loading, error, retry } = useMeteoraPositions(isMeteora ? solana : null);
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
  const tabs = useMemo(() => meteoraTabs(positions), [positions]);

  // The Phoenix tabs' data (#849): gated to the phoenix view like Meteora's.
  // Pacifica reuses the Phoenix view (#857): same components with a venue
  // prop; it has no orders route, so only Phoenix loads orders.
  const isPhoenix = app === 'phoenix';
  const isPerps = isPhoenix || app === 'pacifica';
  const perpVenue = app === 'pacifica' ? 'pacifica' : 'phoenix';
  const perp = usePerpPositions(perpVenue, isPerps ? solana : null);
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
          accessibilityLabel="Back to Portfolio"
          hitSlop={8}
          style={styles.back}
        >
          <MaterialIcons name="arrow-back" size={24} color={color.text} />
        </Pressable>
        <Text numberOfLines={1} accessibilityRole="header" style={styles.title}>
          {appViewTitle(app)}
        </Text>
      </View>
      {/* Meteora (#902): top block, then the shared tab row with its bodies —
          Positions through MeteoraPositionsTab, Orders and History through
          the shared body. Phoenix (#848) keeps its top block in this scroll;
          Polymarket (#774) mounts below with its own scroll instead.
          #774 passes the same solana/evm the shell received. */}
      {app === 'meteora' ? (
        <ScrollView
          style={styles.meteoraScroll}
          contentContainerStyle={styles.meteoraContent}
          showsVerticalScrollIndicator={false}
        >
          <MeteoraAppTop summaryState={summaryState} />
          <PortfolioTabBar tabs={tabs} activeTab={activeTab} onChange={setActiveTab} />
          {/* #942: the body below the tab row dims while the summary is
              stale; the tab row itself stays full strength and tappable. */}
          <View style={{ opacity: tabBodyOpacity(stale) }}>
            {activeTab === 'positions' ? (
              <MeteoraPositionsTab
                positions={positions}
                loading={loading}
                error={error}
                retry={retry}
                onChanged={onChanged}
                pools={pools}
              />
            ) : (
              <PortfolioTabBody tabKey={activeTab} tab={tabs[activeTab]} />
            )}
          </View>
        </ScrollView>
      ) : isPerps ? (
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
        <PolymarketAppView solana={solana} evm={evm} onOpenMove={onOpenMove} />
      ) : app === 'spot' && onSwapFromSpot ? (
        <SpotTokenList solana={solana} evm={evm} onSwap={onSwapFromSpot} />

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
  // The Meteora tabs scroll under the fixed header; the shell's horizontal
  // padding applies, and the content stacks with the Polymarket view's gap.
  meteoraScroll: { flex: 1 },
  meteoraContent: { gap: 12, paddingBottom: 40 },
});
