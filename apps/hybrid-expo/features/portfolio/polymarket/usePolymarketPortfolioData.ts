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
  type OpenOrder,
  type PortfolioData,
} from '@/features/polymarket/polymarket.api';
import {
  applyPolymarketUserEvent,
  isPolymarketTradeEvent,
  usePolymarketUserStream,
} from '@/features/polymarket/usePolymarketUserStream';
import { usePolymarketProfileStore } from '@/features/polymarket/portfolio/profile-store';
import type { OrderSnapshot } from '@/features/polymarket/orderLifecycle';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import type { PolymarketWallet } from '@/hooks/usePolymarketWallet';

interface UsePolymarketPortfolioDataOptions {
  poly: PolymarketWallet;
  walletScopedKey: string;
  isEnabled: boolean;
  suspended?: boolean;
  /** Keep separate evidence for cash, holdings and order reservations. */
  accountOverview?: boolean;
  /** Invoked by `resetWalletScopedState` so sibling hooks clear their state too. */
  onWalletReset?: () => void;
}

/** Open orders can change without a trade message. Don't release a buy or
 * sale hold against cash or positions sampled before the change. */
function sameOrders(previous: OpenOrder[], next: OpenOrder[]) {
  return previous.length === next.length && previous.every((order, index) => {
    const row = next[index];
    return order.id === row.id && order.asset_id === row.asset_id && order.side === row.side &&
      order.status === row.status && order.price === row.price &&
      order.original_size === row.original_size && order.size_matched === row.size_matched;
  });
}

export function usePolymarketPortfolioData({
  poly,
  walletScopedKey,
  isEnabled,
  suspended = false,
  accountOverview = false,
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
  const [ordersRead, setOrdersRead] = useState<{ scope: typeof scope; fresh: boolean; data: OrderSnapshot }>();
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
    setOrdersRead(undefined);
  }, [resetProfileStore, scope]);

  useEffect(() => {
    if (walletScopedKeyRef.current === walletScopedKey) return;
    walletScopedKeyRef.current = walletScopedKey;
    if (!suspended) resetWalletScopedState();
  }, [walletScopedKey, suspended, resetWalletScopedState]);

  const refresh = useCallback(async (quiet: boolean, observed?: OrderSnapshot) => {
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
    // If a fill retires the reservation, sample cash and holdings after
    // that evidence. The pre-fill balance cannot fund a second action.
    const orderRequest = quiet ? null : observed ?? fetchOpenOrders(client, accountOverview);
    const [orderRead] = await Promise.allSettled([orderRequest]);
    if (mounted.current !== scope || sequence !== scope.sequence) return;
    const [positions, balance] = await Promise.allSettled([fetchPortfolio(client), fetchClobBalance(client)]);
    if (mounted.current !== scope || sequence !== scope.sequence) return;
    scope.pending = false;
    const data = positions.status === 'fulfilled' ? positions.value : null;
    const funds = balance.status === 'fulfilled' ? balance.value : null;
    if (data) setPortfolio(data);
    setVerified(data ? { scope, data } : undefined);
    // Never replace the last known orders with an empty list on CLOB failure.
    const validOrders = orderRead.status === 'fulfilled' && (!orderRead.value?.current || orderRead.value.current());
    if (orders === scope.orders && funds && (!accountOverview || data) && validOrders && orderRead.value) {
      setOpenOrders(orderRead.value);
      setOrdersRead({ scope, fresh: !orderRead.value.incomplete, data: orderRead.value });
    } else if (orders === scope.orders) {
      setOrdersRead(previous => previous?.scope === scope ? { ...previous, fresh: false } : undefined);
    }
    if (funds || !quiet) {
      if (funds || !accountOverview) setCashBalance(funds?.balance ?? null);
      setPolymarketUnavailable(!funds);
    }
    const failed = !data || !funds || !validOrders;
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
  }, [scope, accountOverview, poly.polygonAddress, setActivityFreshness, setPortfolio, setOpenOrders,
    setCashBalance, setPolymarketUnavailable, markProfileLoaded, setPortfolioLoading]);

  const loadPortfolio = useCallback(() => refresh(false), [refresh]);
  const refreshPortfolioQuietly = useCallback(() => refresh(true), [refresh]);

  const refreshOpenOrdersQuietly = useCallback(async () => {
    if (!scope.enabled || !scope.client || mounted.current !== scope || scope.fetchingOrders ||
      (accountOverview && scope.pending)) return;
    const request = ++scope.orders;
    scope.fetchingOrders = true;
    try {
      const orders = await fetchOpenOrders(scope.client, accountOverview);
      if (mounted.current === scope && request === scope.orders) {
        if (accountOverview) {
          if (('incomplete' in orders && orders.incomplete) || !ordersRead?.fresh ||
              ordersRead.scope !== scope || ordersRead.data !== openOrders ||
              (ordersRead.data.current && !ordersRead.data.current()) ||
              !sameOrders(openOrders, orders)) await refresh(false, orders);
          return;
        }
        setOpenOrders(orders);
      }
    } catch {
      if (mounted.current === scope && request === scope.orders) {
        setOrdersRead(previous => previous?.scope === scope ? { ...previous, fresh: false } : undefined);
        setActivityFreshness((prev) => ({ ...prev, stale: true, error: 'Could not refresh' }));
      }
    } finally {
      scope.fetchingOrders = false;
    }
  }, [scope, accountOverview, ordersRead, openOrders, refresh, setActivityFreshness, setOpenOrders]);

  const realtimeStatus = usePolymarketUserStream(
    scope.enabled ? poly.client : null,
    (event) => {
      if (mounted.current !== scope || !scope.enabled) return;
      // MATCHED and partial fills can arrive as order events only. Retire
      // earlier REST generations before publishing even a provisional row.
      if (accountOverview) void loadPortfolio();
      setOpenOrders((orders) => applyPolymarketUserEvent(orders, event));
      if (!accountOverview && isPolymarketTradeEvent(event)) void refreshPortfolioQuietly();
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

  // A cancel can finish after sign-out or after another owner has populated
  // the shared store. Its result must never replace that owner's reads.
  const publishOrders = useCallback<typeof setOpenOrders>(update => {
    if (mounted.current !== scope || !scope.enabled) return;
    // A delayed cancel response is a signal to resync, not evidence that the
    // newer stream or the old cash balance still matches the returned array.
    if (accountOverview && Array.isArray(update)) void loadPortfolio();
    else setOpenOrders(update);
  }, [scope, accountOverview, loadPortfolio, setOpenOrders]);
  const publishFreshness = useCallback<typeof setActivityFreshness>(update => {
    if (mounted.current === scope && scope.enabled) setActivityFreshness(update);
  }, [scope, setActivityFreshness]);

  return {
    portfolio,
    ordersKnown: ordersRead?.scope === scope,
    ordersFresh: ordersRead?.scope === scope && ordersRead.fresh && ordersRead.data === openOrders &&
      (!ordersRead.data.current || ordersRead.data.current()),
    positionsFresh: verified?.scope === scope && verified.data === portfolio,
    cashBalance,
    // Retain the last confirmed commitment alongside its old balance while
    // the stream change is provisional. Never display a newly freed amount.
    openOrders: accountOverview && ordersRead?.scope === scope ? ordersRead.data : openOrders,
    portfolioLoading,
    polymarketUnavailable,
    activityFreshness,
    realtimeStatus,
    loadPortfolio,
    resetWalletScopedState,
    setOpenOrders: publishOrders,
    setActivityFreshness: publishFreshness,
    setPolymarketUnavailable,
  };
}
