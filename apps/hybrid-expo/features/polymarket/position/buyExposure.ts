import { PositionFilterType, PositionStatus, type SecureClient } from '@polymarket/client';
import type { Match } from '../catalog/model';
import type { PolymarketInspectionTarget } from '../polymarket.navigation';
import { decimal, exposure, owns, positionMarket, slate } from './exposure';

export type BuyExposure = {
  conflict: boolean;
  cases: { label: string; net: number; payout: number; wins?: boolean }[] | null;
};

// Only use the same verified ownership cycle and independent-outcome rules
// as Position. No trade history or an incomplete page cannot prove cost basis.
export async function readBuyExposure(secure: SecureClient, wallet: string, event: Match,
  target: PolymarketInspectionTarget): Promise<BuyExposure | null> {
  const selected = positionMarket(event, { conditionId: target.conditionId, heldAsset: target.assetId });
  if (!selected || secure.account.wallet.toLowerCase() !== wallet.toLowerCase()) return null;
  const eventId = [event.id];
  const held = await secure.listPositions({
    eventId, status: PositionStatus.Open, filterType: PositionFilterType.Tokens, filterAmount: 0,
    includeArchived: true, pageSize: 100,
  }).firstPage();
  if (held.items.some(p => p.wallet.toLowerCase() !== wallet.toLowerCase())) return null;
  const positions = held.items.filter(p => (decimal(p.currentSize) ?? -1) > 0);
  const exclusive = slate(event, selected.line);
  const conflict = positions.some(p => {
    const side = positionMarket(event, { conditionId: p.conditionId, heldAsset: p.assetId });
    if (!side || p.assetId === target.assetId || !owns(p, wallet, side)) return false;
    if (side.link.marketId === target.marketId) return true;
    // Two different No picks can still both win in a three-way race.
    return exclusive.length > 1 && !exclusive.some(winner =>
      (selected.line.id === winner.id) === /^yes$/i.test(selected.label) &&
      (side.line.id === winner.id) === /^yes$/i.test(side.label));
  });
  if (held.hasMore || held.limitReached || positions.length !== held.items.length) {
    return { conflict, cases: null };
  }
  if (!positions.length) return { conflict: false, cases: [] };
  const [closed, history] = await Promise.all([
    secure.listPositions({ eventId, status: PositionStatus.Closed, pageSize: 100 }).firstPage().catch(() => null),
    secure.listActivity({ eventId, window: 'full', pageSize: 100 }).firstPage().catch(() => null),
  ]);
  if (secure.account.wallet.toLowerCase() !== wallet.toLowerCase()) return null;
  const complete = !!closed && !!history && !closed.hasMore && !closed.limitReached && !history.hasMore && !history.limitReached;
  const result = exposure(selected, wallet, positions, closed?.items ?? [], history?.items ?? [], complete, true);
  const independent = !result?.grouped && positions.some(p => p.conditionId.toLowerCase() !== target.conditionId.toLowerCase());
  return { conflict, cases: independent ? null : result?.scenarios ?? null };
}
