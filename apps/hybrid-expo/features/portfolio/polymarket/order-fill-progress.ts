/**
 * orderFillProgress — open-order fill numbers for the Orders tab (#847,
 * wallet.html frame "8. App views > Polymarket · Orders" at d39cd349).
 * percent = clamp(round(size_matched / original_size * 100), 0, 100) with the
 * caption "{n}% filled"; a zero fill still shows "0% filled" (the mock's first
 * order). Orders whose sizes are missing, non-numeric or non-positive show no
 * fill bar, so the helper returns null.
 */

import type { OpenOrder } from '@/features/polymarket/polymarket.api';

export interface OrderFillProgress {
  percent: number;
  label: string;
}

export function orderFillProgress(
  order: Partial<Pick<OpenOrder, 'original_size' | 'size_matched'>>,
): OrderFillProgress | null {
  const originalSize = Number.parseFloat(order.original_size ?? '');
  const matchedSize = Number.parseFloat(order.size_matched ?? '');
  if (!Number.isFinite(originalSize) || !Number.isFinite(matchedSize) || originalSize <= 0) {
    return null;
  }
  const percent = Math.min(100, Math.max(0, Math.round((matchedSize / originalSize) * 100)));
  return { percent, label: `${percent}% filled` };
}
