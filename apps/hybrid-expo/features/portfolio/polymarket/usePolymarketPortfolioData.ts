/**
 * usePolymarketPortfolioData — the Polymarket profile screen's data layer
 * (#738, extracted verbatim from `polymarket.portfolio.tsx`).
 *
 * Owns the shared wallet-scoped profile store plus everything that feeds it:
 * `loadPortfolio`, both quiet refreshes, the user stream, the focus refresh,
 * the 15s/7s activity intervals, `resetWalletScopedState` and the
 * load-on-enable effect. Pure move — poll intervals, stream wiring and reset
 * ordering are unchanged.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';

import {
  fetchClobBalance,
  fetchOpenOrders,
  fetchPortfolio,
  type PortfolioData,
} from '@/features/polymarket/polymarket.api';
import {
  applyPolymarketUserEvent,
  isPolymarketTradeEvent,
  usePolymarketUserStream,
} from '@/features/polymarket/usePolymarketUserStream';
import { usePolymarketProfileStore } from '@/features/polymarket/portfolio/profile-store';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import type { PolymarketWallet } from '@/hooks/usePolymarketWallet';

interface UsePolymarketPortfolioDataOptions {
  poly: PolymarketWallet;
  walletScopedKey: string;
  isEnabled: boolean;
  suspended?: boolean;
  /** Invoked by `resetWalletScopedState` so sibling hooks clear their state too. */
  onWalletReset?: () => void;
}

export function usePolymarketPortfolioData({
  poly,
  walletScopedKey,
  isEnabled,
  suspended = false,
  onWalletReset,
}: UsePolymarketPortfolioDataOptions) {
  // Account data belongs to the Polymarket profile domain, not the route
  // instance. The shared wallet-scoped store survives navigation while still
  // resetting whenever the active signer/deposit wallet changes.
  const {
    portfolio,
    cashBalance,
    openOrders,
    portfolioLoading,
    polymarketUnavailable,
    activityFreshness,
    hasLoaded: profileHasLoaded,
    setPortfolio,
    setCashBalance,
    setOpenOrders,
    setPortfolioLoading,
    setPolymarketUnavailable,
    setActivityFreshness,
    markLoaded: markProfileLoaded,
    reset: resetProfileStore,
  } = usePolymarketProfileStore(walletScopedKey);

  const onWalletResetRef = useRef(onWalletReset);
  useEffect(() => {
    onWalletResetRef.current = onWalletReset;
  });
  const walletScopedKeyRef = useRef(walletScopedKey);
  // A wallet can reconnect with a new client at the same address. Old reads
  // must not re-enable settlement or overwrite the replacement's snapshot.
  const scope = useMemo(() => ({
    client: poly.client, key: walletScopedKey, enabled: isEnabled && !suspended,
    sequence: 0, orders: 0, pending: false, fetchingOrders: false,
  }), [poly.client, walletScopedKey, isEnabled, suspended]);
  const mounted = useRef<typeof scope | null>(null);
  const [verified, setVerified] = useState<{ scope: typeof scope; data: PortfolioData }>();
  useLayoutEffect(() => {
    mounted.current = scope;
    return () => {
      mounted.current = null;
      scope.sequence++;
      scope.orders++;
    };
  }, [scope]);

  const resetWalletScopedState = useCallback(() => {
    resetProfileStore();
    onWalletResetRef.current?.();
    scope.sequence++;
    scope.orders++;
    scope.pending = false;
    scope.fetchingOrders = false;
    setVerified(undefined);
  }, [resetProfileStore, scope]);

  useEffect(() => {
    if (walletScopedKeyRef.current === walletScopedKey) return;
    walletScopedKeyRef.current = walletScopedKey;
    if (!suspended) resetWalletScopedState();
  }, [walletScopedKey, suspended, resetWalletScopedState]);

  const refresh = useCallback(async (quiet: boolean) => {
    const client = scope.client;
    if (!scope.enabled || !client || !poly.polygonAddress || mounted.current !== scope ||
        (quiet && scope.pending)) return;
    const sequence = ++scope.sequence;
    const orders = quiet ? null : ++scope.orders;
    scope.pending = true;
    if (!quiet) {
      setVerified(undefined);
      setActivityFreshness((previous) => ({ ...previous, loading: true, error: null }));
    }
    const [positions, balance, orderRead] = await Promise.allSettled([
      fetchPortfolio(client),
      fetchClobBalance(client),
      quiet ? null : fetchOpenOrders(client),
    ]);
    if (mounted.current !== scope || sequence !== scope.sequence) return;
    scope.pending = false;
    const data = positions.status === 'fulfilled' ? positions.value : null;
    const funds = balance.status === 'fulfilled' ? balance.value : null;
    if (data) setPortfolio(data);
    setVerified(data ? { scope, data } : undefined);
    // Never replace the last known orders with an empty list on CLOB failure.
    if (orders === scope.orders && funds && orderRead.status === 'fulfilled' && orderRead.value) {
      setOpenOrders(orderRead.value);
    }
    if (funds || !quiet) {
      setCashBalance(funds?.balance ?? null);
      setPolymarketUnavailable(!funds);
    }
    const failed = !data || !funds || orderRead.status === 'rejected';
    setActivityFreshness((previous) => ({
      lastUpdatedAt: failed ? previous.lastUpdatedAt : Date.now(),
      loading: false,
      stale: failed,
      error: failed ? 'Could not refresh' : null,
    }));
    if (!quiet) {
      markProfileLoaded();
      setPortfolioLoading(false);
    }
  }, [scope, poly.polygonAddress, setActivityFreshness, setPortfolio, setOpenOrders,
    setCashBalance, setPolymarketUnavailable, markProfileLoaded, setPortfolioLoading]);

  const loadPortfolio = useCallback(() => refresh(false), [refresh]);
  const refreshPortfolioQuietly = useCallback(() => refresh(true), [refresh]);

  const refreshOpenOrdersQuietly = useCallback(async () => {
    if (!scope.enabled || !scope.client || mounted.current !== scope || scope.fetchingOrders) return;
    const request = ++scope.orders;
    scope.fetchingOrders = true;
    try {
      const orders = await fetchOpenOrders(scope.client);
      if (mounted.current === scope && request === scope.orders) setOpenOrders(orders);
    } catch {
      if (mounted.current === scope && request === scope.orders)
        setActivityFreshness((prev) => ({ ...prev, stale: true, error: 'Could not refresh' }));
    } finally {
      scope.fetchingOrders = false;
    }
  }, [scope, setActivityFreshness, setOpenOrders]);

  const realtimeStatus = usePolymarketUserStream(
    scope.enabled ? poly.client : null,
    (event) => {
      if (mounted.current !== scope || !scope.enabled) return;
      setOpenOrders((orders) => applyPolymarketUserEvent(orders, event));
      if (isPolymarketTradeEvent(event)) void refreshPortfolioQuietly();
    },
    loadPortfolio,
  );

  // Fetch portfolio when enabled
  useEffect(() => {
    // Orders covers the compact list, but both screens share the profile
    // store. Only the visible reader may publish or reset this wallet.
    if (suspended) return;
    if (!isEnabled || !poly.polygonAddress || !poly.client) {
      resetWalletScopedState();
      setPortfolioLoading(false);
      return;
    }
    // Keep a previously loaded wallet snapshot visible while its fresh data is
    // requested. Full-page loading is reserved for the first load only.
    if (!profileHasLoaded) setPortfolioLoading(true);
    void loadPortfolio();
    // `profileHasLoaded` is intentionally a point-in-time decision for this
    // wallet activation. Adding it below would trigger a duplicate request when
    // the first load marks the shared snapshot ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isEnabled,
    suspended,
    poly.client,
    loadPortfolio,
    poly.polygonAddress,
    resetWalletScopedState,
    setPortfolioLoading,
  ]);

  // Refresh when screen regains focus (e.g. returning from position detail after sell)
  const hasMounted = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (hasMounted.current && isEnabled && poly.polygonAddress) {
        void loadPortfolio();
      }
      hasMounted.current = true;
    }, [isEnabled, loadPortfolio, poly.polygonAddress]),
  );

  useFocusedAppStateInterval(() => void refreshPortfolioQuietly(), 15_000, {
    enabled: Boolean(scope.enabled && poly.polygonAddress),
    resetKey: `${poly.polygonAddress ?? ''}:${poly.tradingAddress ?? ''}`,
  });

  useFocusedAppStateInterval(() => void refreshOpenOrdersQuietly(), 7_000, {
    enabled: Boolean(scope.enabled && poly.polygonAddress),
    resetKey: poly.polygonAddress,
  });

  return {
    portfolio,
    positionsFresh: verified?.scope === scope && verified.data === portfolio,
    cashBalance,
    openOrders,
    portfolioLoading,
    polymarketUnavailable,
    activityFreshness,
    realtimeStatus,
    loadPortfolio,
    resetWalletScopedState,
    setOpenOrders,
    setActivityFreshness,
    setPolymarketUnavailable,
  };
}
