import type { WalletPerpPositionDetail } from '@myboon/shared/wallet-summary';

export function triggerBar(p: WalletPerpPositionDetail) {
  const valid = (n: number | null) => (n !== null && Number.isFinite(n) && n > 0 ? n : null);
  const tp = { label: 'TP', price: valid(p.takeProfitPriceUsd) };
  const sl = { label: 'SL', price: valid(p.stopLossPriceUsd) };
  const [left, right] =
    tp.price !== null && sl.price !== null && tp.price !== sl.price
      ? tp.price < sl.price
        ? [tp, sl]
        : [sl, tp]
      : p.side === 'short'
        ? [tp, sl]
        : [sl, tp];
  const mark = valid(p.markPriceUsd);
  const dot =
    mark === null
      ? null
      : left.price !== null && right.price !== null && left.price !== right.price
        ? Math.max(0, Math.min(100, 100 * ((mark - left.price) / (right.price - left.price))))
        : 50;
  return { left, right, dot };
}
export const probability = (price: number | null) =>
  price !== null && Number.isFinite(price) && price >= 0 && price <= 1 ? price * 100 : null;
