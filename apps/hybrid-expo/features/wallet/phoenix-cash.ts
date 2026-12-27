import type { WalletSummary } from '@myboon/shared/wallet-summary';
import { uiAmountToAtomicFloor } from './move/move-amount';

/** A limit is expressed in whole USDC micros. A known zero differs from missing permission. */
export function phoenixLimit(value?: number | null): number | null {
  if (value == null) return null;
  const raw = uiAmountToAtomicFloor(value, 6);
  return raw !== null && Number.isSafeInteger(Number(raw)) ? Number(raw) / 1e6 : null;
}

/** Never fall back to owned collateral or trading margin, including on old API responses. */
export function phoenixCash(summary: WalletSummary | null): number | null {
  const slot = summary?.apps.phoenix;
  return slot?.status === 'ok' ? phoenixLimit(slot.summary?.withdrawableUsdc) : null;
}
