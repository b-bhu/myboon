import bs58 from 'bs58';
import type { SwapOrderResponse } from './swap.types';

export function routeReady(order: SwapOrderResponse | null, now: number): order is SwapOrderResponse {
  return !!order && !!order.route?.length && order.route.every(step => !!step.label && step.percent > 0)
    && (order.expiresAt == null || Date.parse(order.expiresAt) > now);
}

export function impactLabel(order: SwapOrderResponse | null, current: boolean, now: number) {
  return current && routeReady(order, now) && order.priceImpactPct != null && Number.isFinite(order.priceImpactPct)
    ? order.priceImpactPct.toLocaleString('en-US', { maximumFractionDigits: 2 }) + '%' : 'Unavailable';
}

export function termsChanged(seen: SwapOrderResponse, next: SwapOrderResponse) {
  return seen.inputMint !== next.inputMint || seen.outputMint !== next.outputMint
    || seen.inAmountAtomic !== next.inAmountAtomic || seen.slippageBps !== next.slippageBps
    || BigInt(next.minimumOutAmountAtomic) < BigInt(seen.minimumOutAmountAtomic)
    || BigInt(next.outAmountAtomic) < BigInt(seen.minimumOutAmountAtomic)
    || seen.fees.providerFeeBps !== next.fees.providerFeeBps;
}

type Fees = SwapOrderResponse['fees'];
const networkFields = ['signatureFeeLamports', 'priorityFeeLamports', 'rentFeeLamports'] as const;

function validAmount(value: unknown) {
  return value === null || (typeof value === 'string' && /^\d{1,20}$/.test(value) && BigInt(value) < (1n << 64n));
}

/** The mapper uses null for missing values. Never turn invalid digits into free fees. */
export function validateWalletFees(fees: Fees) {
  if (!fees || !networkFields.every((key) => validAmount(fees[key])) ||
    !validAmount(fees.providerFeeAtomic) || fees.myboonFeeAtomic !== '0' ||
    (fees.providerFeeBps !== null && (!Number.isInteger(fees.providerFeeBps) ||
      fees.providerFeeBps < 0 || fees.providerFeeBps > 10_000))) {
    throw new Error('Invalid fee disclosure.');
  }
  if (BigInt(fees.providerFeeAtomic ?? '0') > 0n) {
    const mint = fees.providerFeeMint;
    if (!mint || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint) || bs58.decode(mint).length !== 32)
      throw new Error('Invalid provider fee mint.');
  }
}

export function disclosedNetworkCost(fees: Fees): bigint | null {
  if (networkFields.every((key) => fees[key] === null)) return null;
  return networkFields.reduce((sum, key) => sum + BigInt(fees[key] ?? '0'), 0n);
}

export type WalletFeeNotice = 'Fees changed. Review before swapping.' | 'Review the fee limit before swapping.';

/** Compare to the confirmed terms, never to an intermediate quote from a silent retry. */
export function walletFeeNotice(
  approved: Fees,
  next: Fees,
  building: boolean,
  limitReviewed: boolean,
): WalletFeeNotice | null {
  const previous = disclosedNetworkCost(approved);
  const total = disclosedNetworkCost(next);
  const fee = BigInt(next.providerFeeAtomic ?? '0');
  const changedCoverage = networkFields.some((key) =>
    approved[key] === null ? BigInt(next[key] ?? '0') > 0n : next[key] === null,
  );
  if (changedCoverage || (total ?? 0n) > (previous ?? 0n) ||
    (approved.providerFeeAtomic !== null && next.providerFeeAtomic === null) ||
    fee > BigInt(approved.providerFeeAtomic ?? '0') ||
    (fee > 0n && approved.providerFeeMint !== next.providerFeeMint))
    return 'Fees changed. Review before swapping.';
  if (building && total === null && !limitReviewed) return 'Review the fee limit before swapping.';
  return null;
}
