import type { OpenOrder, PortfolioData } from '@/features/polymarket/polymarket.api';
import type { PolymarketProfileAccountState } from '@/features/polymarket/portfolio/profile-state';
import { formatShowingLabel } from '@/features/polymarket/portfolio/portfolio-totals';
import { resolveCashOutNow } from '@myboon/shared/wallet-summary';
import { EMPTY_PORTFOLIO_POSITIONS, getOrderCost } from './polymarket.format';

export interface PolymarketPortfolioTotalsInput {
  portfolio: PortfolioData | null;
  openOrders: OpenOrder[];
  cashBalance: number | null;
  accountState: PolymarketProfileAccountState;
}

export interface PolymarketPortfolioTotals {
  positions: PortfolioData['positions'];
  redeemablePositions: PortfolioData['redeemablePositions'];
  closedPositions: PortfolioData['closedPositions'];
  portfolioSummary: PortfolioData['summary'] | null;
  cashOutNow: number | null;
  showingLabel: string | null;
  readyToCollect: number;
  waitingPickValue: number;
  activePicksValue: number | null;
  polymarketValue: number | null;
  portfolioVisible: boolean;
  accountStateLabel: string;
  accountStatePositive: boolean;
  actionsDisabled: boolean;
}

export function derivePolymarketTotals(input: PolymarketPortfolioTotalsInput): PolymarketPortfolioTotals {
  const { portfolio, openOrders, cashBalance, accountState } = input;
  const positions = portfolio?.openOutcomes ?? portfolio?.positions ?? EMPTY_PORTFOLIO_POSITIONS;
  const redeemablePositions = portfolio?.redeemablePositions ?? [];
  const closedPositions = portfolio?.closedPositions ?? [];
  // #447: totals come from the API summary (every page, up to the ceiling),
  // never re-summed over the capped list.
  const portfolioSummary = portfolio?.summary ?? null;
  const heldValue = resolveCashOutNow(portfolio);
  const current = portfolioSummary?.openValue !== undefined;
  const cashOutNow = portfolioSummary?.openValue ?? heldValue;
  const labels: string[] = [];
  if (portfolioSummary && current) {
    if (portfolioSummary.openPositions > positions.length) {
      labels.push(`Showing ${positions.length} of ${portfolioSummary.openPositions} open`);
    }
    const winners = portfolioSummary.collectibleCount ?? 0;
    if (winners > redeemablePositions.length) {
      labels.push(`Showing ${redeemablePositions.length} of ${winners} ready to collect`);
    }
  }
  const showingLabel = current ? labels.join(' · ') || null : formatShowingLabel(portfolioSummary);
  const readyToCollect = portfolio?.summary.readyToCollect ?? redeemablePositions.reduce((sum, p) => sum + (p.currentValue ?? 0), 0);
  const waitingPickValue = openOrders.reduce((sum, order) => sum + getOrderCost(order), 0);
  // Current SDK snapshots include winners in the held union. Account cash
  // already includes reserves. Older cached summaries used separate totals.
  const activePicksValue = current || cashOutNow === null ? cashOutNow : cashOutNow + waitingPickValue;
  const polymarketValue = cashBalance === null || activePicksValue === null
    ? null
    : current
      ? heldValue === null || portfolioSummary?.totalsPartial ? null : cashBalance + heldValue
      : cashBalance + activePicksValue + readyToCollect;
  const portfolioVisible = accountState === 'ready' || accountState === 'session_expired';
  const accountStateLabel = accountState === 'ready'
    ? 'Account protected'
    : accountState === 'session_expired'
      ? 'Reconnect needed'
      : accountState === 'preparing'
        ? 'Checking account'
        : accountState === 'signed_out'
          ? 'Not connected'
          : accountState === 'unsupported'
            ? 'Wallet unsupported'
            : 'Setup needed';
  const accountStatePositive = accountState === 'ready';

  const actionsDisabled = accountState !== 'ready';

  return {
    positions,
    redeemablePositions,
    closedPositions,
    portfolioSummary,
    cashOutNow,
    showingLabel,
    readyToCollect,
    waitingPickValue,
    activePicksValue,
    polymarketValue,
    portfolioVisible,
    accountStateLabel,
    accountStatePositive,
    actionsDisabled,
  };
}
