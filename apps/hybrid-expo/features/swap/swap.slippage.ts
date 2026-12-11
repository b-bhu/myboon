/**
 * Auto slippage and the one silent retry for a blocked prepare (issue #1179).
 * Pure decisions only: the controller owns the quote calls, the build and the screen.
 */
import { SwapOrderExpiredError, SwapPriceChangedError } from '@/features/swap/swap.errors';

/** The smallest tolerance Auto allows: provider picks below this are asked again at it. */
export const AUTO_SLIPPAGE_FLOOR_BPS = 50;

/**
 * The slippage a quote is asked again at, or null when the quote stands. On Auto the
 * provider's own tolerance can come back below the floor: the same ask is repeated at
 * the floor so the minimum received on screen, the built order and the simulation all
 * use 0.5%. A tolerance of 50 or more, or a quote that named none, stands as it is.
 */
export function autoSlippageFloorBps(quoteSlippageBps: number | undefined): number | null {
  if (typeof quoteSlippageBps !== 'number' || !Number.isFinite(quoteSlippageBps)) return null;
  return quoteSlippageBps < AUTO_SLIPPAGE_FLOOR_BPS ? AUTO_SLIPPAGE_FLOOR_BPS : null;
}

/**
 * True when a prepare that stopped here gets its one silent answer: the quote is
 * fetched again and the order rebuilt before anything is signed. A price that moved
 * past what the person saw (a quote, an order or a simulation under the minimum), or
 * an order too close to expiry, is such a block. Everything else is final, and one
 * retry is all there is: a second failure of the same kind is shown to the person.
 */
export function shouldRetrySwapBlock(error: unknown, alreadyRetried: boolean): boolean {
  if (alreadyRetried) return false;
  if (error instanceof SwapPriceChangedError) return true;
  if (error instanceof SwapOrderExpiredError) return true;
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : null;
  return code === 'PRICE_CHANGED' || code === 'ORDER_EXPIRED' || code === 'SIMULATED_OUTPUT_BELOW_MINIMUM';
}
