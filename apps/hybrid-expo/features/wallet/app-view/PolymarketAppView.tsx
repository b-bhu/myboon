/**
 * Wallet app view — Polymarket tabs, Positions · Orders · History (issue #773).
 *
 * The tabs plug in under the app view header and the top block: a history
 * row's View market opens the market screen, and redeem, cash out and cancel
 * run in place through the unchanged hook flows. Everything is imported from
 * the extracted pieces — the data (`usePolymarketPortfolioData`), account
 * setup and cash-out hooks, the three tab builders, `PolymarketSettingsSheet`
 * and the tab bar shared with `VenuePortfolioScreen` — nothing is copied from
 * the old screen. The old route `/markets/polymarket/profile` is retired
 * (#1138); the settings stay reachable from the gear above the tabs.
 *
 * #772 adds `PolymarketAppTop` (the three headline figures and the Deposit |
 * Withdraw strip) as the first child of this scroll, above the gear and the
 * tab bar, so all three scroll together. AppView supplies the addresses.
 * Only the explicit Orders link supplies an initial tab for this opening.
 *
 * #1065: the strip's Deposit and Withdraw taps no longer open Polymarket's
 * own sheets from here — they hand a Move prefill (`{ to: 'polymarket' }` /
 * `{ from: 'polymarket' }`) to the Wallet through `onOpenMove`, which closes
 * the app view and opens Move. The sheet keeps its other entry point: the
 * settings sheet still runs handleWithdrawPress, which mounts WithdrawModal
 * here (the old profile screen that also mounted it is retired under #1138).
 */

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { AppTopBarIconButton } from '@/components/AppTopBar';
import { CashOutConfirmModal } from '@/features/polymarket/components/CashOutConfirmModal';
import { truncateUsd } from '@/features/polymarket/formatPolymarketMoney';
import { WithdrawModal } from '@/components/polymarket/WithdrawModal';
import { getPolymarketMarketHref } from '@/features/polymarket/polymarket.navigation';
import { ownedPositionHref } from '@/features/polymarket/position/positionLink';
import type { MovePrefill } from '@/features/wallet/move-prefill';
import { OutcomeCards } from './OutcomeCards';
import { AccountBreakdown, PolymarketAccountTop, PolymarketAppTop } from './PolymarketAppTop';
import { projectAccountOverview } from '@/features/polymarket/accountOverview';
import { isPolymarketPreviewEnabled } from '@/features/polymarket/navigationSession';
import { operationsEnabled, ProfileOperations } from '@/features/polymarket/TradingConfirmation';
import { OrderManager, useOrderLabels } from '@/features/polymarket/OrderManager';
import { HistoryFeed } from '@/features/polymarket/HistoryFeed';
import {
  buildPolymarketActivityItems,
} from '@/features/polymarket/polymarketActivityState';
import { usePositionSellQuotes } from '@/features/polymarket/positionSellQuotes';
import { useWallet } from '@/hooks/useWallet';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { usePrivyWallet } from '@/hooks/usePrivyWallet';
import { useOddsFormat } from '@/hooks/useOddsFormat';
import { ConnectionSheet } from '@/features/wallet/components/ConnectionSheet';
import {
  maskEmail,
} from '@/features/portfolio/polymarket/polymarket.format';
import { usePolymarketPortfolioData } from '@/features/portfolio/polymarket/usePolymarketPortfolioData';
import { usePolymarketAccountSetup } from '@/features/portfolio/polymarket/usePolymarketAccountSetup';
import { usePolymarketCashOut } from '@/features/portfolio/polymarket/usePolymarketCashOut';
import { usePolymarketSettings } from '@/features/portfolio/polymarket/usePolymarketSettings';
import { PolymarketSettingsSheet } from '@/features/portfolio/polymarket/PolymarketSettingsSheet';
import { derivePolymarketTotals } from '@/features/portfolio/polymarket/polymarket.totals';
import {
  buildPolymarketHistoryRows,
  getPolymarketVisibleActivity,
} from '@/features/portfolio/polymarket/PolymarketHistoryTab';
import { buildPolymarketOrdersTab } from '@/features/portfolio/polymarket/PolymarketOrdersTab';
import { buildPolymarketPositionsTab } from '@/features/portfolio/polymarket/PolymarketPositionsTab';
import { styles as polyStyles } from '@/features/portfolio/polymarket/polymarket.portfolio.styles';
import { PortfolioTabBar, PortfolioTabBody } from '@/features/portfolio/VenuePortfolioScreen';
import type {
  PortfolioTabKey,
  VenuePortfolioScreenTab,
} from '@/features/portfolio/VenuePortfolioScreen';
import { semantic } from '@/theme';

export function PolymarketAppView({
  compact = false,
  suspended = false,
  onCompactLoading,
  onCompactRetry,
  cashButtonRef,
  initialTab,
  onTabChange,
  solana,
  evm,
  onOpenMove,
}: {
  compact?: boolean;
  suspended?: boolean;
  onCompactLoading?: (loading: boolean) => void;
  onCompactRetry?: () => void;
  cashButtonRef?: Ref<View>;
  initialTab?: PortfolioTabKey;
  onTabChange?: (tab: PortfolioTabKey) => void;
  solana: string | null;
  evm: string | null;
  /** #1065: the strip hands Move the Polymarket prefill; AppView passes the Wallet's open-Move path. */
  onOpenMove?: (prefill: MovePrefill) => void;
}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // Shared Wallet entry also has a compact variant. Neither can bypass the
  // preview guard via a legacy sell, redeem, cancel or withdrawal callback.
  const legacyActions = !isPolymarketPreviewEnabled();
  const preview = !compact && !legacyActions;
  const breakdownTrigger = useRef<View>(null);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  // Same reads as the venue screen: Solana is only a withdrawal destination —
  // Polymarket settles on Polygon, so `poly` is the source of truth.
  const { address: solanaAddress } = useWallet();
  const privy = usePrivyWallet();
  const privyAuthMethod = privy.authMethod;
  const privyDisconnect = privy.disconnect;
  const poly = usePolymarketWallet();
  const walletAddress = poly.signer?.descriptor.address ?? null;
  const walletScopedKey = poly.signer
    ? `${poly.signer.descriptor.address.toLowerCase()}:${poly.polygonAddress ?? ''}:${poly.tradingAddress ?? ''}`
    : 'disconnected';
  const { format: oddsFormat, setFormat: setOddsFormat } = useOddsFormat();
  const [busy, setBusy] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const openWithdrawModal = useCallback(() => setWithdrawOpen(true), []);

  const [refreshing, setRefreshing] = useState(false);
  const isEnabled = Boolean(poly.isReady && poly.polygonAddress);

  // Settings-sheet state machine (#740): open/view, currency, quick amounts
  // and sign-out; the sheet is one copy under `features/portfolio/polymarket/`.
  const settings = usePolymarketSettings({ privyDisconnect });

  // Data, setup and cash-out live in hooks (#738). The wallet-scope reset must
  // also clear cash-out state, so the screen bridges the two via a ref the
  // cash-out hook fills below.
  const clearCashOutPositionRef = useRef<() => void>(() => {});
  const {
    portfolio: snapshot,
    positionsFresh,
    cashBalance,
    openOrders: orders,
    ordersKnown,
    ordersFresh,
    portfolioLoading,
    activityFreshness,
    realtimeStatus,
    loadPortfolio,
    resetWalletScopedState,
    setOpenOrders,
    setActivityFreshness,
    setPolymarketUnavailable,
  } = usePolymarketPortfolioData({
    poly,
    walletScopedKey,
    suspended,
    accountOverview: preview,
    isEnabled,
    onWalletReset: () => {
      clearCashOutPositionRef.current();
      setWithdrawOpen(false);
      setBreakdownOpen(false);
    },
  });
  useLayoutEffect(() => {
    if (compact) onCompactLoading?.(portfolioLoading || activityFreshness.loading || refreshing);
  }, [compact, onCompactLoading, portfolioLoading, activityFreshness.loading, refreshing]);
  const {
    accountState,
    handleConnectPolymarketAccount,
    handleReconnect,
    connectSheet,
    handleSheetConnected,
    handleSheetClose,
    handleWithdrawPress,
  } = usePolymarketAccountSetup({
    previewOperations: isPolymarketPreviewEnabled() ? operationsEnabled() : undefined,
    poly,
    walletAddress,
    isEnabled,
    busy,
    isPrivyUser: privy.isPrivyUser,
    setBusy,
    loadPortfolio,
    setPolymarketUnavailable,
    solanaAddress,
    dismissSettings: settings.dismissSettings,
    openWithdrawModal,
  });

  // #1065: the strip hands Deposit and Withdraw to Move instead of the app's
  // own sheets — the Wallet closes the app view and opens Move with
  // Polymarket prefilled (Deposit fills To, Withdraw fills From). The sheet
  // keeps its other entry point: the settings sheet still runs
  // handleWithdrawPress and mounts WithdrawModal below.
  const handleOpenMoveDeposit = useCallback(
    () => onOpenMove?.({ to: 'polymarket' }),
    [onOpenMove],
  );
  const handleOpenMoveWithdraw = useCallback(
    () => onOpenMove?.({ from: 'polymarket' }),
    [onOpenMove],
  );

  const maskedIdentity = maskEmail(privy.identityEmail);
  const authLabel = privyAuthMethod === 'google'
    ? 'Google'
    : privyAuthMethod === 'email'
      ? 'Email'
      : privyAuthMethod === 'wallet'
        ? 'Wallet'
        : null;

  const { closeSettings } = settings;
  const handleDisconnectPolymarket = useCallback(() => {
    Alert.alert(
      'Disconnect Polymarket?',
      'This revokes the Polymarket API key on the server and removes its encrypted device copy. Your wallet and funds are unchanged.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: () => {
            setBusy(true);
            poly.disable()
              .then(() => {
                closeSettings();
                resetWalletScopedState();
              })
              .catch((error: unknown) => {
                Alert.alert(
                  'Polymarket was not disconnected',
                  error instanceof Error
                    ? error.message
                    : 'The API key could not be revoked. Your local Polymarket credentials were preserved.',
                );
              })
              .finally(() => setBusy(false));
          },
        },
      ],
    );
  }, [poly, resetWalletScopedState, closeSettings]);

  const onRefresh = useCallback(async () => {
    if (compact) onCompactRetry?.();
    setRefreshing(true);
    await loadPortfolio();
    setRefreshing(false);
  }, [compact, loadPortfolio, onCompactRetry]);

  const handleOpenMarket = useCallback((slug: string) => {
    router.push(getPolymarketMarketHref(slug));
  }, [router]);

  const [activeTab, setActiveTab] = useState<PortfolioTabKey>(initialTab ?? 'positions');
  const deposit = poly.tradingAddress?.toLowerCase();
  const canRead = !preview || (!!walletAddress && (accountState === 'ready' || accountState === 'session_expired'));
  const portfolio = canRead && deposit && deposit === evm?.toLowerCase() &&
    deposit === poly.client?.account.wallet.toLowerCase() &&
    snapshot?.address.toLowerCase() === deposit ? snapshot : null;
  const openOrders = useMemo(() => !preview || (portfolio && ordersKnown) ? orders : [],
    [preview, portfolio, ordersKnown, orders]);
  const {
    positions,
    redeemablePositions,
    closedPositions,
    showingLabel,
    readyToCollect,
    portfolioVisible,
    actionsDisabled,
  } = derivePolymarketTotals({
    portfolio,
    openOrders,
    cashBalance,
    accountState,
  });
  // `refresh` reloads every open quote; the cash-out sheet's Retry uses it (#846).
  const { quotes: sellQuotes, booksByAsset: sellQuoteBooks, refresh: refreshSellQuotes } = usePositionSellQuotes(positions);
  const pending = portfolioLoading || activityFreshness.loading || refreshing;
  const warning = !portfolio ? 'Positions unavailable'
    : portfolio.summary.totalsPartial ? 'Incomplete positions'
    : activityFreshness.error ? 'Could not refresh'
    : !positionsFresh || activityFreshness.stale ? 'Positions may be stale'
    : null;
  const account = useMemo(() => projectAccountOverview({
    wallet: deposit ?? null, portfolio: preview ? portfolio : null, cashBalance,
    openOrders: ordersKnown ? openOrders : null,
    fresh: !suspended && !actionsDisabled && !pending && !warning && ordersFresh,
  }), [deposit, portfolio, preview, cashBalance, ordersKnown, openOrders, suspended, actionsDisabled, pending, warning, ordersFresh]);
  const accountWarning = !portfolio ? 'Account unavailable'
    : account.partial ? 'Partial totals. Some positions could not be verified.'
    : warning || !ordersFresh ? 'Balances may be out of date.'
    : !account.complete ? 'Account totals are incomplete.' : null;
  const unsafe = preview && account.spendableCash === null;
  const locked = suspended || actionsDisabled || pending || !!warning || unsafe || (!compact && activeTab !== 'positions');
  const canWithdraw = !preview || (account.spendableCash !== null && account.spendableCash > 0);
  const actionScope = useRef<typeof account | null>(null);
  useLayoutEffect(() => {
    actionScope.current = account;
    if (!canWithdraw) setWithdrawOpen(false);
    return () => { actionScope.current = null; };
  }, [account, canWithdraw]);
  const sellable = useMemo(() => preview
    ? positions.filter(position => (account.freeShares.get(position.asset) ?? 0) > 0)
    : positions, [preview, account, positions]);

  const [review, selectOrder] = useState<{ client: typeof poly.client; key: string; id: string }>();
  const orderReady = preview && !suspended && !!portfolio && !!poly.client && !!walletAddress &&
    !!deposit && accountState === 'ready';
  // History has independent reads. Losing a portfolio source must not hide
  // local receipts or bypass the existing gate for reviewing open orders.
  const historyReady = preview && !suspended && !!poly.client && !!walletAddress && !!deposit &&
    deposit === evm?.toLowerCase() && deposit === poly.client.account.wallet.toLowerCase() && accountState === 'ready';
  const reviewOrder = useCallback((id: string) => {
    if (orderReady) selectOrder({ key: walletScopedKey, client: poly.client, id });
  }, [orderReady, walletScopedKey, poly.client]);
  useLayoutEffect(() => {
    if (!orderReady || review?.key !== walletScopedKey || review?.client !== poly.client) selectOrder(undefined);
  }, [review, orderReady, walletScopedKey, poly.client]);
  const cashOut = usePolymarketCashOut({
    reviewCancel: preview ? reviewOrder : undefined,
    poly,
    loadPortfolio,
    actionsDisabled: !legacyActions || locked,
    positions: sellable,
    reviewSale: legacyActions ? undefined : position => {
      if (actionScope.current === account && !locked) router.push(ownedPositionHref(position));
    },
    redeemablePositions,
    sellQuotes,
    setOpenOrders,
    setActivityFreshness,
  });
  // Filled after usePolymarketCashOut so the data hook's wallet-scope reset can
  // clear the cash-out position (see the onWalletReset bridge above).
  clearCashOutPositionRef.current = cashOut.clearCashOutPosition;

  const sortedOrders = useMemo(
    () => [...openOrders].sort((left, right) => (right.created_at ?? 0) - (left.created_at ?? 0)),
    [openOrders],
  );
  const closedItems = useMemo(
    () => buildPolymarketActivityItems({
      positions: [],
      redeemablePositions: [],
      openOrders: [],
      closedPositions,
    }),
    [closedPositions],
  );
  const visibleActivity = useMemo(
    () => getPolymarketVisibleActivity(portfolio?.activity ?? [], closedItems),
    [closedItems, portfolio],
  );

  const { redeemableRows, positionRows } = buildPolymarketPositionsTab({
    redeemablePositions,
    positions,
    sellQuotes,
    redeemingId: cashOut.redeemingId,
    redeemError: cashOut.redeemError,
    actionsDisabled: locked,
    polyClient: legacyActions ? poly.client : null,
    onCollect: legacyActions ? cashOut.collect : async () => {},
    onCashOut: legacyActions ? cashOut.handleCashOut : () => {},
    onOpenMarket: handleOpenMarket,
    onOpenPosition: preview ? position => {
      if (sellable.includes(position) && !locked) cashOut.handleCashOut(position);
      else if (!suspended && actionScope.current === account) router.push(ownedPositionHref(position));
    } : undefined,
    lockedShares: preview ? account.lockedShares : undefined,
  });

  const labels = useOrderLabels(preview && activeTab === 'orders' ? sortedOrders : []);
  const { orderRows, reservedTotal } = buildPolymarketOrdersTab({
    sortedOrders,
    cancellingId: cashOut.cancellingId,
    cancelError: cashOut.cancelError,
    actionsDisabled: preview ? !orderReady : !legacyActions || actionsDisabled || unsafe,
    onReview: preview ? reviewOrder : undefined,
    labels,
    onCancel: cashOut.handleCancel,
    reservedCash: preview ? account.reservedCash : undefined,
  });

  const reservedNote = useMemo(
    () => (reservedTotal === null
      ? null
      : (
        <Text style={polyStyles.showingNote}>
          Reserved for these orders: {truncateUsd(reservedTotal)} pUSD
        </Text>
      )),
    [reservedTotal],
  );

  const tabs = useMemo(() => {
    const ready = portfolioVisible && !portfolioLoading && (!preview || !!portfolio);
    const build = (rows: VenuePortfolioScreenTab['sections']): VenuePortfolioScreenTab => ({
      status: ready ? 'ready' : 'loading',
      sections: rows,
    });

    const freshnessNote = () =>
      activityFreshness.error || realtimeStatus === 'degraded' ? (
        <Text style={polyStyles.freshNote}>
          {activityFreshness.error
            ?? (realtimeStatus === 'degraded' ? 'Live updates delayed; using periodic refresh' : null)}
        </Text>
      ) : null;

    const settled = !!activityFreshness.error || activityFreshness.lastUpdatedAt !== null;
    const missed = preview && portfolioVisible && !portfolio && !pending && settled;
    const unavailable = (ready || missed) && warning && !redeemableRows.length && !positionRows.length;
    const unavailableTab = { status: pending ? 'loading' as const : 'failed' as const,
      sections: [], error: accountWarning ?? 'Read unavailable', onRetry: onRefresh };
    return {
      positions: unavailable ? {
        status: pending ? 'loading' as const : 'failed' as const, sections: [], error: warning, onRetry: onRefresh,
      } : {
        ...build([
          { key: 'ready', label: 'Ready to collect', rows: redeemableRows },
          { key: 'positions', label: 'Open positions', rows: positionRows },
        ]),
        empty: ready
          ? {
              title: 'No positions yet',
              message: openOrders.length > 0 ? 'Your open orders are still waiting to match.' : 'Choose a market and your position will appear here.',
            }
          : null,
        above: (
          <>
            {warning && !preview && <Text style={polyStyles.freshNote} accessibilityRole="button" onPress={onRefresh}>
              {pending ? 'Refreshing positions…' : warning + ' · Retry'}
            </Text>}
            {showingLabel && <Text style={polyStyles.showingNote}>{preview ? showingLabel.replace(' · ', '\n') : showingLabel}</Text>}
          </>
        ),
        below: freshnessNote(),
      },
      orders: preview && ((!ordersFresh && !orderRows.length) || missed) ? unavailableTab : {
        ...build([{ key: 'orders', label: 'Open orders', rows: orderRows }]),
        empty: ready
          ? { title: 'No open orders', message: 'Limit orders waiting to match will appear here.' }
          : null,
        above: preview && !ordersFresh ? <Text style={polyStyles.freshNote} accessibilityRole="button" onPress={onRefresh}>
          {pending ? 'Checking open orders…' : 'Orders may be incomplete. Retry'}
        </Text> : null,
        below: (
          <>
            {reservedNote}
            {freshnessNote()}
          </>
        ),
      },
      history: preview ? build([]) : {
        ...build([{
          key: 'history',
          label: 'Recent market activity',
          rows: buildPolymarketHistoryRows({
            closedItems,
            visibleActivity,
            onOpenMarket: handleOpenMarket,
          }),
        }]),
        empty: ready
          ? { title: 'No market activity yet', message: 'Trades, settlements and payouts reported by Polymarket will appear here.' }
          : null,
        above: null,
        below: freshnessNote(),
      },
    };
  }, [
    portfolioVisible, portfolioLoading, portfolio, preview, ordersFresh, accountWarning, redeemableRows, positionRows, orderRows,
    closedItems, visibleActivity, openOrders, activityFreshness,
    realtimeStatus, showingLabel, reservedNote, handleOpenMarket, warning, pending, onRefresh,
  ]);

  return (
    <View style={compact ? undefined : styles.screen} testID="polymarket-app-view">
      {compact ? (
        portfolioVisible && portfolio ? (
          <OutcomeCards key={walletScopedKey}
            cash={cashBalance} ready={portfolio.summary.totalsPartial ? null : readyToCollect} showingLabel={showingLabel}
            positions={positions} redeemablePositions={redeemablePositions}
            sellQuotes={sellQuotes} onCashOut={cashOut.handleCashOut}
            onOpenPosition={legacyActions || locked ? undefined : cashOut.handleCashOut}
            redeemingId={cashOut.redeemingId} redeemError={cashOut.redeemError}
            onCollect={cashOut.collect} polyClient={poly.client}
            move={handleOpenMoveWithdraw} cashButtonRef={cashButtonRef} retry={onRefresh}
            warning={warning}
            actionsDisabled={!legacyActions || locked}
          />
        ) : <Text style={polyStyles.showingNote} accessibilityRole="button" onPress={onRefresh}>{pending?'Loading…':'Positions unavailable · Retry'}</Text>
      ) : (
      <ScrollView
        accessibilityElementsHidden={breakdownOpen}
        importantForAccessibility={breakdownOpen ? 'no-hide-descendants' : 'auto'}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={semantic.text.accentDim} />
        }
      >
        {/* Top block + Deposit | Withdraw strip, scrolling with the tabs (#772);
            the addresses arrive from AppView with #774. #1065: the strip's
            taps open Move prefilled instead of the app's own sheets. */}
        {preview ? <PolymarketAccountTop
          account={account}
          state={accountState}
          pending={pending}
          suspended={suspended}
          warning={accountWarning}
          trigger={breakdownTrigger}
          onBreakdown={() => setBreakdownOpen(true)}
          onConnect={accountState === 'session_expired' ? handleReconnect : handleConnectPolymarketAccount}
          onRetry={onRefresh}
          onDeposit={unsafe || !onOpenMove ? undefined : () => {
            if (actionScope.current === account) handleOpenMoveDeposit();
          }}
          onWithdraw={!canWithdraw || !onOpenMove ? undefined : () => {
            if (actionScope.current === account) handleOpenMoveWithdraw();
          }}
        /> : <PolymarketAppTop
          solana={solana}
          evm={evm}
          onDeposit={handleOpenMoveDeposit}
          onWithdraw={handleOpenMoveWithdraw}
        />}

        {!compact && (!preview || activeTab !== 'history') && !suspended && accountState === 'ready' && walletAddress && deposit && poly.client &&
          <ProfileOperations key={walletScopedKey + ':' + orderReady} owner={{ signer: walletAddress, wallet: deposit }}
            client={poly.client} recoveryOnly={!orderReady} />}
        {/* The Polymarket settings stay reachable from the app view (#773). */}
        <View style={styles.gearRow}>
          <AppTopBarIconButton
            icon="settings"
            onPress={settings.openSettings}
            accessibilityLabel="Open Polymarket settings"
          />
        </View>

        {(!preview || historyReady || (portfolioVisible && portfolio && !suspended)) && <>
          <PortfolioTabBar tabs={tabs} activeTab={activeTab} onChange={tab => {
            setActiveTab(tab);
            onTabChange?.(tab);
          }} />
          {preview && activeTab === 'history' ? (
            historyReady && deposit && walletAddress && poly.client
              ? <HistoryFeed key={walletScopedKey} owner={{ signer: walletAddress, wallet: deposit }}
                  client={poly.client} solana={solanaAddress && solanaAddress === solana ? solanaAddress : null}
                  refreshing={refreshing} onOpenOrder={orderReady ? reviewOrder : undefined} />
              : <Text style={polyStyles.freshNote}>Reconnect to verify your history.</Text>
          ) : <PortfolioTabBody tabKey={activeTab} tab={tabs[activeTab]} />}
        </>}
      </ScrollView>
      )}

      {orderReady && review && review.client === poly.client && review.key === walletScopedKey &&
        poly.client && deposit && walletAddress && <OrderManager client={poly.client}
          owner={{ signer: walletAddress, wallet: deposit }} orderId={review.id}
          close={() => selectOrder(undefined)} changed={() => void loadPortfolio()} />}
      {preview && portfolioVisible && !suspended && (
        <AccountBreakdown
          account={account} trigger={breakdownTrigger} visible={breakdownOpen}
          warning={pending ? 'Refreshing account…' : accountWarning}
          onDismiss={() => setBreakdownOpen(false)}
        />
      )}

      {legacyActions && canWithdraw && poly.polygonAddress && poly.client && solanaAddress && (
        <WithdrawModal
          isOpen={withdrawOpen}
          onClose={() => setWithdrawOpen(false)}
          client={poly.client}
          solanaAddress={solanaAddress}
          cashBalance={preview ? account.spendableCash : cashBalance}
          onSuccess={loadPortfolio}
        />
      )}

      {legacyActions && <CashOutConfirmModal
        visible={cashOut.cashOutPosition !== null}
        position={cashOut.cashOutPosition}
        submitting={cashOut.cashOutSubmitting}
        orderbook={cashOut.cashOutPosition?.asset ? sellQuoteBooks[cashOut.cashOutPosition.asset]?.book ?? null : null}
        quoteLoading={cashOut.cashOutPosition?.asset ? sellQuoteBooks[cashOut.cashOutPosition.asset]?.loading ?? false : false}
        quoteError={cashOut.cashOutPosition?.asset ? sellQuoteBooks[cashOut.cashOutPosition.asset]?.error ?? null : null}
        onClose={cashOut.clearCashOutPosition}
        onConfirm={cashOut.handleConfirmCashOut}
        onRetryQuote={refreshSellQuotes}
      />}

      <PolymarketSettingsSheet
        visible={settings.open}
        settingsView={settings.view}
        setSettingsView={settings.setSettingsView}
        setSettingsOpen={settings.setSettingsOpen}
        closeSettings={settings.closeSettings}
        solanaAddress={solanaAddress}
        currencyFormat={settings.currencyFormat}
        usdToInrRate={settings.usdToInrRate}
        selectCurrencyFormat={settings.selectCurrencyFormat}
        oddsFormat={oddsFormat}
        setOddsFormat={setOddsFormat}
        quickAmounts={settings.quickAmounts}
        quickAmountDraft={settings.quickAmountDraft}
        setQuickAmountDraft={settings.setQuickAmountDraft}
        quickAmountError={settings.quickAmountError}
        quickAmountSaving={settings.quickAmountSaving}
        saveQuickAmounts={settings.saveQuickAmounts}
        signOutBusy={settings.signOutBusy}
        signOutError={settings.signOutError}
        handleSignOut={settings.handleSignOut}
        handleWithdrawPress={legacyActions ? handleWithdrawPress : () => {}}
        withdrawalDisabled={!legacyActions || !canWithdraw}
        handleDisconnectPolymarket={handleDisconnectPolymarket}
        authLabel={authLabel}
        maskedIdentity={maskedIdentity}
        privyAuthMethod={privyAuthMethod}
        walletAddress={walletAddress}
        tradingAddress={poly.tradingAddress ?? null}
        polyReady={poly.isReady}
        isEnabled={isEnabled}
        busy={busy}
        insetsBottom={insets.bottom}
      />
      <ConnectionSheet
        visible={connectSheet.visible}
        chain={connectSheet.chain}
        onConnected={handleSheetConnected}
        onClose={handleSheetClose}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // Sits under the app view header (and the top block); the shell supplies
  // the background, so this stays transparent.
  screen: { flex: 1 },
  content: { padding: 14, paddingBottom: 40, gap: 12 },
  gearRow: { flexDirection: 'row', justifyContent: 'flex-end' },
});
