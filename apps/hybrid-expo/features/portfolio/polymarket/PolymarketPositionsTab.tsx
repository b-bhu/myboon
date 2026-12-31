/**
 * Polymarket portfolio Positions tab model (#736), moved verbatim from
 * `polymarket.portfolio.tsx`: the Ready-to-collect (redeemable) and Open
 * positions row builders that feed the shared venue shell's positions tab.
 * A plain builder — the screen keeps the redeem, cash-out and sell-quote
 * hooks and passes their state in. Pure move — no behaviour change. The
 * redeem action labels (Redeem / Redeeming… / Retry) are #845.
 */

import type { SecureClient } from '@polymarket/client';

import { truncateUsd } from '@/features/polymarket/formatPolymarketMoney';
import { formatPolymarketTitle } from '@/features/polymarket/formatPolymarketTitle';
import { getPositionSellQuote, type PositionSellQuoteMap } from '@/features/polymarket/positionSellQuoteMap';
import type { PortfolioPosition } from '@/features/polymarket/polymarket.api';
import { positionKey } from '@/features/portfolio/polymarket/polymarket.format';
import type { VenuePortfolioRow } from '@/features/portfolio/venue-portfolio.contract';

export interface PolymarketPositionsTabProps {
  redeemablePositions: PortfolioPosition[];
  positions: PortfolioPosition[];
  sellQuotes: PositionSellQuoteMap;
  redeemingId: string | null;
  redeemError: { id: string; message: string } | null;
  actionsDisabled: boolean;
  lockedShares?: ReadonlyMap<string, number>;
  polyClient: SecureClient | null;
  onCollect: (position: PortfolioPosition) => Promise<void>;
  /** Opens a settlement inspection. Only its verified review may offer a hold. */
  reviewCollection?: boolean;
  onCashOut: (position: PortfolioPosition) => void;
  onOpenMarket: (slug: string) => void;
  onOpenPosition?: (position: PortfolioPosition) => void;
}

export interface PolymarketPositionsTabRows {
  redeemableRows: VenuePortfolioRow[];
  positionRows: VenuePortfolioRow[];
}

export function buildPolymarketPositionsTab({
  redeemablePositions,
  positions,
  sellQuotes,
  redeemingId,
  redeemError,
  actionsDisabled,
  lockedShares,
  polyClient,
  onCollect,
  reviewCollection,
  onCashOut,
  onOpenMarket,
  onOpenPosition,
}: PolymarketPositionsTabProps): PolymarketPositionsTabRows {
  const redeemableRows = redeemablePositions.map((position) => ({
    key: `ready:${positionKey(position)}`,
    title: formatPolymarketTitle({ title: position.title, slug: position.slug || position.eventSlug }),
    titleAccent: position.outcome,
    subtitle: reviewCollection ? 'Check payout and affected shares' :
      redeemError?.id === positionKey(position) ? redeemError.message : 'Your winning position · redeem once the market settles',
    value: truncateUsd(position.currentValue),
    actionLabel: reviewCollection ? 'Review' :
      redeemingId === positionKey(position)
        ? 'Redeeming…'
        : redeemError?.id === positionKey(position)
          ? 'Retry'
          : `Redeem ${truncateUsd(position.currentValue)}`,
    actionPending: redeemingId === positionKey(position),
    actionAccessibilityLabel: [reviewCollection ? 'Collect review' : redeemError?.id === positionKey(position) ? 'Retry redeem' : 'Redeem',
      truncateUsd(position.currentValue), position.title, position.outcome].join(' '),
    actionDisabled: reviewCollection ? !polyClient : actionsDisabled || !!redeemingId || !polyClient || !(position.currentValue >= 0.01),
    onActionPress: () => void onCollect(position),
    onPress: onOpenPosition ? () => onOpenPosition(position) : undefined,
  }));

  const positionRows = positions.map((position) => {
    const locked = lockedShares?.get(position.asset) ?? 0;
    if (onOpenPosition) return {
      key: positionKey(position),
      title: formatPolymarketTitle({ title: position.title, slug: position.slug || position.eventSlug }),
      titleAccent: position.outcome,
      subtitle: position.size + ' shares  Entry ' + truncateUsd(position.avgPrice) +
        (locked ? '  ' + locked + ' shares locked' : ''),
      value: truncateUsd(position.currentValue),
      subValue: 'Marked value',
      actionLabel: 'Manage',
      actionAccessibilityLabel: ['Manage', position.title, position.outcome].join(' '),
      actionDisabled: actionsDisabled,
      onPress: () => onOpenPosition(position),
      onActionPress: () => onOpenPosition(position),
    };
    const quote = getPositionSellQuote(sellQuotes, position);
    const pnl = quote?.cashPnl ?? null;
    const currentValue = quote?.estimatedProceeds ?? null;
    return {
      key: positionKey(position),
      title: formatPolymarketTitle({ title: position.title, slug: position.slug || position.eventSlug }),
      titleAccent: position.outcome,
      subtitle: `You paid ${truncateUsd(position.size * position.avgPrice)} · ${Number.isFinite(position.curPrice) ? `${Math.round(position.curPrice * 100)}%` : '--'} chance now`,
      value: currentValue !== null ? truncateUsd(currentValue) : '--',
      valueTone: (pnl !== null ? (pnl < 0 ? 'neg' : 'pos') : undefined) as 'pos' | 'neg' | undefined,
      subValue: pnl === null ? undefined : `${pnl >= 0 ? '+' : ''}${truncateUsd(pnl)}`,
      subValueTone: (pnl !== null ? (pnl < 0 ? 'neg' : 'pos') : undefined) as 'pos' | 'neg' | undefined,
      actionLabel: locked ? `${locked} shares locked` : quote?.loading ? 'Checking…' : 'Cash out',
      actionAccessibilityLabel: ['Cash out', position.title, position.outcome].join(' '),
      actionDisabled: actionsDisabled || !!locked || !polyClient || !quote?.executable || !quote.bestBid || quote.loading || !!quote.error,
      onActionPress: () => onCashOut(position),
      onPress: position.slug ? () => onOpenMarket(position.slug) : undefined,
    };
  });

  return { redeemableRows, positionRows };
}
