/**
 * Polymarket portfolio Orders tab model (#736, moved verbatim from
 * `polymarket.portfolio.tsx`): the open-orders row builder and the reserved
 * total shown under the tab. A plain builder — the screen keeps the cancel
 * callback and the sorted orders (#847 shows "{n}% filled" with Cancel order /
 * Retry labels). Stays react-native-free (no Text import, like the sibling
 * PositionsTab) so `tsx --test` can load it: the reserved note node is
 * rendered by the two screens that own this tab, from `reservedTotal`.
 */

import { truncateUsd } from '@/features/polymarket/formatPolymarketMoney';
import { remainingOrderShares } from '@/features/polymarket/portfolio/profile-portfolio-state';
import type { OpenOrder } from '@/features/polymarket/polymarket.api';
import { formatAge, orderCost } from '@/features/portfolio/polymarket/polymarket.format';
import { orderFillProgress } from '@/features/portfolio/polymarket/order-fill-progress';
import { getPolymarketActivityStatusLabel } from '@/features/polymarket/polymarketActivityStatus';
import type { VenuePortfolioRow } from '@/features/portfolio/venue-portfolio.contract';

export interface PolymarketOrdersTabProps {
  sortedOrders: OpenOrder[];
  cancellingId: string | null;
  /** The last failed cancel, same shape as redeemError (#847); null when idle. */
  cancelError: { id: string; message: string } | null;
  actionsDisabled: boolean;
  reservedCash?: number | null;
  onCancel: (orderId: string) => Promise<void>;
}

export interface PolymarketOrdersTabRows {
  orderRows: VenuePortfolioRow[];
  /** Reserved pUSD across the open orders; null means "no open orders, no note". */
  reservedTotal: number | null;
}

export function buildPolymarketOrdersTab({
  sortedOrders,
  cancellingId,
  cancelError,
  actionsDisabled,
  reservedCash,
  onCancel,
}: PolymarketOrdersTabProps): PolymarketOrdersTabRows {
  const orderRows = sortedOrders.map((order) => {
    const cost = orderCost(order);
    const sale = reservedCash !== undefined && order.side.toUpperCase() === 'SELL';
    const remaining = remainingOrderShares(order);
    const waitingLabel = order.status === 'cancel_requested'
      ? getPolymarketActivityStatusLabel('cancel_requested')
      : order.status === 'local-pending'
        ? getPolymarketActivityStatusLabel('syncing')
        : getPolymarketActivityStatusLabel('waiting_to_match');
    const fill = orderFillProgress(order);
    const inFlight = cancellingId === order.id;
    const cancelRequested = order.status === 'cancel_requested';
    return {
      key: order.id,
      title: order.market || 'Polymarket',
      titleAccent: order.outcome || undefined,
      subtitle: [
        `${Math.round((Number.parseFloat(order.price) || 0) * 100)}¢`,
        sale && remaining !== null ? `${Number(remaining.toFixed(6))} shares locked`
          : cost === null || reservedCash === null ? null : `${truncateUsd(cost)} reserved`,
        formatAge(order.created_at),
      ].filter(Boolean).join(reservedCash === undefined ? ' · ' : '  '),
      value: waitingLabel,
      fillPercent: fill?.percent,
      fillLabel: fill?.label,
      actionLabel: inFlight
        ? 'Cancelling…'
        : cancelRequested
          ? 'Requested'
          : cancelError?.id === order.id
            ? 'Retry'
            : 'Cancel order',
      actionPending: inFlight,
      actionDisabled: actionsDisabled || cancelRequested,
      onActionPress: () => void onCancel(order.id),
      onPress: undefined,
    };
  });

  const reservedTotal = reservedCash !== undefined ? reservedCash || null : sortedOrders.length > 0
    ? sortedOrders.reduce((sum, order) => sum + (orderCost(order) ?? 0), 0)
    : null;

  return { orderRows, reservedTotal };
}
