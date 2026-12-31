/**
 * usePolymarketCashOut — cash out, redeem ("collect") and cancel for the
 * Polymarket profile screen (#738, extracted verbatim from
 * `polymarket.portfolio.tsx`).
 *
 * Cash out is the unchanged `CashOutConfirmModal` → `placeBet` SELL FOK flow;
 * redemption runs through `redeemPosition` + `redeemErrors`; cancel flags the
 * order via the CLOB and flags the activity as stale when the refresh fails.
 */

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert } from 'react-native';

import {
  cancelOrder,
  fetchOpenOrders,
  placeBet,
  redeemPosition,
} from '@/features/polymarket/polymarket.api';
import type { OpenOrder, PortfolioPosition } from '@/features/polymarket/polymarket.api';
import type { PolymarketDataFreshness } from '@/features/polymarket/polymarketActivityState';
import { formatRedeemError, logRedeemError } from '@/features/polymarket/redeemErrors';
import { positionKey } from '@/features/portfolio/polymarket/polymarket.format';
import type { PolymarketWallet } from '@/hooks/usePolymarketWallet';
import type { PositionSellQuoteMap } from '@/features/polymarket/positionSellQuoteMap';

type OrderUpdate = OpenOrder[] | ((previous: OpenOrder[]) => OpenOrder[]);
type FreshnessUpdate =
  | PolymarketDataFreshness
  | ((previous: PolymarketDataFreshness) => PolymarketDataFreshness);

interface UsePolymarketCashOutOptions {
  poly: PolymarketWallet;
  loadPortfolio: () => Promise<void>;
  actionsDisabled: boolean;
  positions: PortfolioPosition[];
  reviewSale?: (position: PortfolioPosition) => void;
  reviewClaim?: (position: PortfolioPosition) => void;
  redeemablePositions: PortfolioPosition[];
  sellQuotes: PositionSellQuoteMap;
  reviewCancel?: (orderId: string) => void;
  setOpenOrders: (update: OrderUpdate) => void;
  setActivityFreshness: (update: FreshnessUpdate) => void;
}

// Compact Holdings can unmount while a collection is still pending. Keep
// settlement locks across views for the lifetime of this SDK client.
const collections = new WeakMap<NonNullable<PolymarketWallet['client']>, Set<string>>();

export function usePolymarketCashOut({
  poly,
  loadPortfolio,
  actionsDisabled,
  positions,
  reviewSale,
  reviewClaim,
  redeemablePositions,
  sellQuotes,
  setOpenOrders,
  reviewCancel,
  setActivityFreshness,
}: UsePolymarketCashOutOptions) {
  const [selection, select] = useState<{ position: PortfolioPosition; client: typeof poly.client } | null>(null);
  const selected = useRef<typeof selection>(null);
  const submitting = useRef(false);
  const [cashOutSubmitting, setCashOutSubmitting] = useState(false);

  const [cancellingId, setCancellingId] = useState<string | null>(null);
  // Per-order cancel failure (#847), same shape as redeemError: { id, message }.
  const [cancelError, setCancelError] = useState<{ id: string; message: string } | null>(null);

  // Redeem flow state, lifted from the retired ProfilePortfolioTabs component.
  const [redeemingId, setRedeemingId] = useState<string | null>(null);
  const [redeemError, setRedeemError] = useState<{ id: string; message: string } | null>(null);

  const collecting = useRef(false);
  const redeemed = useRef(new Set<string>());

  // A foreground refresh can replace the list without changing the holding.
  // Retire old press handlers on every replacement, but keep a review open
  // through equivalent reads. Identity, quantity or price changes revoke it.
  const client = poly.client;
  const snapshot = useMemo(() => ({
    client, positions, redeemablePositions, actionsDisabled, sellQuotes, selection, reviewSale, reviewClaim,
  }), [client, positions, redeemablePositions, actionsDisabled, sellQuotes, selection, reviewSale, reviewClaim]);
  const current = useRef<typeof snapshot | null>(null);
  const cashOutPosition = selection && selection.client === client && !actionsDisabled
    ? positions.find(row => positionKey(row) === positionKey(selection.position)
      && row.proxyWallet.toLowerCase() === selection.position.proxyWallet.toLowerCase()
      && row.size === selection.position.size && row.curPrice === selection.position.curPrice
      && row.currentValue === selection.position.currentValue && row.avgPrice === selection.position.avgPrice
      && row.outcome === selection.position.outcome) ?? null : null;

  const clearCashOutPosition = useCallback(() => {
    selected.current = null;
    select(null);
  }, []);

  useLayoutEffect(() => {
    current.current = snapshot;
    if (selection && !cashOutPosition) clearCashOutPosition();
    return () => { current.current = null; };
  }, [snapshot, selection, cashOutPosition, clearCashOutPosition]);

  function eligible(position: PortfolioPosition, rows: PortfolioPosition[]) {
    return current.current === snapshot && !actionsDisabled && !!client &&
      client.account.wallet.toLowerCase() === position.proxyWallet.toLowerCase() &&
      rows.includes(position);
  }

  function handleCashOut(position: PortfolioPosition) {
    // Preview never authorizes a sale from the card's whole-position quote.
    // Navigate to the owned side and re-read locks, terms and executable bids.
    if (reviewSale) {
      if (current.current === snapshot && positions.includes(position) && client &&
          client.account.wallet.toLowerCase() === position.proxyWallet.toLowerCase()) reviewSale(position);
      return;
    }
    if (!eligible(position, positions) || selected.current || collecting.current || submitting.current) return;
    const quote = sellQuotes[positionKey(position)];
    if (!quote?.executable || !quote.bestBid || quote.asset !== position.asset || quote.loading || quote.error) return;
    selected.current = { position, client };
    select(selected.current);
  }

  async function handleConfirmCashOut(size: number, limitPrice: number) {
    if (reviewSale) return;
    const position = cashOutPosition;
    if (!position || !eligible(position, positions) || selected.current !== selection || submitting.current) return;
    const quote = sellQuotes[positionKey(position)];
    if (!quote?.executable || !quote.bestBid || quote.asset !== position.asset || quote.loading ||
      quote.error || quote.limitPrice !== limitPrice || size !== position.size) return;

    if (!position.asset) {
      Alert.alert('Cash out failed', 'Missing token ID for this position.');
      return;
    }

    submitting.current = true;
    if (!poly.canSignLocally) {
      try {
        await poly.enable();
      } catch (err: unknown) {
        submitting.current = false;
        const msg = err instanceof Error ? err.message : 'Failed to enable Polymarket account';
        Alert.alert('Wallet', msg);
        return;
      }
    }

    if (!poly.client || !eligible(position, positions) || selected.current !== selection) {
      submitting.current = false;
      return;
    }

    setCashOutSubmitting(true);
    try {
      const result = await placeBet(poly.client, {
        tokenID: position.asset,
        price: limitPrice,
        size,
        side: 'SELL',
        orderType: 'FOK',
      });
      if (!result.success) throw new Error(result.error || 'Cash out failed');

      if (selected.current === selection) clearCashOutPosition();
      await loadPortfolio();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Alert.alert('Cash out failed', msg);
    } finally {
      submitting.current = false;
      setCashOutSubmitting(false);
    }
  }

  const handleCancel = useCallback(async (orderId: string) => {
    if (!poly.client || cancellingId || current.current !== snapshot) return;
    if (reviewCancel) { reviewCancel(orderId); return; }
    if (actionsDisabled) return;
    setCancelError(null);
    setCancellingId(orderId);
    try {
      const result = await cancelOrder(poly.client, orderId);
      if (result.ok) {
        setOpenOrders((prev) => prev.map((order) =>
          order.id === orderId ? { ...order, status: 'cancel_requested' } : order
        ));
        void fetchOpenOrders(poly.client)
          .then(setOpenOrders)
          .catch(() => {
            setActivityFreshness((previous) => ({
              ...previous,
              stale: true,
              error: 'Could not refresh',
            }));
          });
      } else {
        setCancelError({ id: orderId, message: result.error ?? 'Unknown error' });
      }
    } catch {
      setCancelError({ id: orderId, message: 'Network error' });
    } finally {
      setCancellingId(null);
    }
  }, [cancellingId, poly.client, setActivityFreshness, setOpenOrders, actionsDisabled, reviewCancel, snapshot]);

  async function collect(position: PortfolioPosition) {
    if (reviewClaim) {
      if (current.current === snapshot && redeemablePositions.includes(position) && client &&
          client.account.wallet.toLowerCase() === position.proxyWallet.toLowerCase()) reviewClaim(position);
      return;
    }
    const id = positionKey(position);
    const settlement = position.proxyWallet.toLowerCase() + ':' + position.conditionId;
    if (!eligible(position, redeemablePositions) || !poly.client || selected.current || redeemingId || collecting.current ||
      !(position.currentValue >= 0.01)) return;
    const claims = collections.get(poly.client) ?? new Set<string>();
    if (claims.has(settlement) || redeemed.current.has(settlement)) {
      setRedeemError({ id, message: 'Collection already submitted. Refresh to check status.' });
      return;
    }
    claims.add(settlement);
    collections.set(poly.client, claims);
    collecting.current = true;
    setRedeemingId(id);
    setRedeemError(null);
    try {
      const result = await redeemPosition(poly.client, {
        conditionId: position.conditionId,
      });
      if (!result.ok) throw new Error(result.error || 'Collect failed');
      redeemed.current.add(settlement);
      await loadPortfolio();
    } catch (error) {
      if (!redeemed.current.has(settlement)) claims.delete(settlement);
      logRedeemError('profile-positions-tab', error, position);
      setRedeemError({ id, message: formatRedeemError(error) });
    } finally {
      collecting.current = false;
      setRedeemingId(null);
    }
  }

  return {
    cashOutPosition,
    cashOutSubmitting,
    clearCashOutPosition,
    handleCashOut,
    handleConfirmCashOut,
    cancellingId,
    cancelError,
    handleCancel,
    redeemingId,
    redeemError,
    collect,
  };
}
