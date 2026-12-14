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
