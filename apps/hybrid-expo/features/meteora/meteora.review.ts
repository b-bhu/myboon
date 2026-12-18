import type { MeteoraPoolDetail, MeteoraStrategy } from '@myboon/shared/meteora';
import type { MeteoraPhaseTwoPreview } from './meteora.form';
import type { MeteoraPreviewCost } from './meteora.form';

export interface MeteoraPositionReview {
  pool: MeteoraPoolDetail;
  preview: MeteoraPhaseTwoPreview;
  inputKey: string;
  walletAddress: string;
  amountX: string;
  amountY: string;
  strategy: MeteoraStrategy;
  inverted: boolean;
  addMode: boolean;
  costs?: MeteoraPreviewCost[];
  transactionCount?: number;
}

/** Consent applies only to the exact quote and inputs shown in the review. */
export function isMeteoraReviewCurrent(
  review: MeteoraPositionReview | null,
  preview: MeteoraPhaseTwoPreview | null,
  context: {
    inputKey: string;
    poolAddress: string | null;
    walletAddress: string | null;
    ready: boolean;
    nowMs?: number;
  },
): boolean {
  if (!review || !preview || !context.ready) return false;
  return review.preview === preview
    && review.inputKey === context.inputKey
    && review.pool.address === context.poolAddress
    && !!context.walletAddress
    && review.walletAddress === context.walletAddress
    && preview.walletAddress === context.walletAddress
    && preview.canExecute
    && !preview.warnings.some((warning) => warning.blocking)
    && Date.parse(preview.expiresAt) > (context.nowMs ?? Date.now());
}

/** Bind a gesture to immutable displayed economics, even if a provider reuses its quote id. */
export function depositConsentKey(review: MeteoraPositionReview) {
  const { preview } = review;
  return JSON.stringify([
    review.walletAddress, review.pool.address, review.inputKey, review.amountX, review.amountY,
    review.strategy, preview.id, preview.createdAt, preview.expiresAt,
    preview.minBinId, preview.maxBinId, preview.executableMinPrice, preview.executableMaxPrice,
    preview.requiredAmountX, preview.requiredAmountY, preview.currentPrice, preview.liquiditySlippageBps,
    preview.nativeReserve, preview.reviewedCosts, review.costs, preview.transactionCount,
  ]);
}

export function missingDepositCost(preview: MeteoraPhaseTwoPreview): string | null {
  const costs = preview.reviewedCosts;
  if (!costs || !costs.complete || costs.tokenAccountRentLamports == null) return 'Token account rent unavailable';
  if (costs.maximumNetworkFeeLamports == null) return 'Network fee unavailable';
  if (!preview.nativeReserve || !Number.isFinite(Number(preview.nativeReserve))) return 'Total SOL estimate unavailable';
  if (!Number.isInteger(preview.liquiditySlippageBps)) return 'Slippage unavailable';
  if (!Number.isInteger(preview.transactionCount) || preview.transactionCount < 1) return 'Transaction count unavailable';
  return null;
}
