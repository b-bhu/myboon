/**
 * Plain words for every Swap failure (docs/specs/wallet-swap-flow.md section 3.8).
 * Validator, API and RPC messages and codes never reach the screen: they go to
 * `warnSwapError` (console.warn) and each failure is reduced to one of the kinds
 * below. A kind has a short reason (the slider's small line) and an action (the
 * slider's big line); read together they are the sentence from the spec table.
 */

export type SwapFailureKind =
  | 'rejected'
  | 'price-changed'
  | 'order-expired'
  | 'slippage'
  | 'no-sol'
  | 'unavailable'
  | 'checking'
  | 'no-route'
  | 'other';

export interface PlainSwapError {
  kind: SwapFailureKind;
  /** Short reason, shown on the slider's small line. Empty when the user cancelled. */
  reason: string;
  /** What the slider offers, shown on its big line. Empty when the user cancelled. */
  action: string;
  /** Whether tapping the slider tries again. */
  retryable: boolean;
}

const COPY: Record<SwapFailureKind, Omit<PlainSwapError, 'kind'>> = {
  rejected: { reason: '', action: '', retryable: true },
  'price-changed': { reason: 'Price changed.', action: 'Tap to see the new price.', retryable: true },
  'order-expired': { reason: 'Quote expired.', action: 'Tap to get a new quote.', retryable: true },
  slippage: {
    reason: 'Price moved too much. Nothing was spent.',
    action: 'Try again or raise slippage.',
    retryable: true,
  },
  'no-sol': { reason: 'Add a little SOL for network fees.', action: 'Not enough SOL for fees', retryable: false },
  unavailable: {
    reason: 'Swaps are unavailable right now.',
    action: 'Try again in a minute.',
    retryable: true,
  },
  checking: { reason: 'Checking your swap…', action: 'Checking your swap…', retryable: false },
  'no-route': { reason: 'No route', action: 'Try a different amount', retryable: false },
  other: {
    reason: "This swap couldn't be built.",
    action: 'Try a different amount.',
    retryable: true,
  },
};

export function plainSwapError(kind: SwapFailureKind): PlainSwapError {
  return { kind, ...COPY[kind] };
}

/** The price moved past what the user saw, or the quote ran out, before anything was signed. */
export class SwapPriceChangedError extends Error {
  readonly code = 'PRICE_CHANGED';
  constructor(message = 'The price moved beyond the quote the user saw.') {
    super(message);
    this.name = 'SwapPriceChangedError';
  }
}

/** The order's life on the chain ran out before anything was signed; the quote is stale, the price is not. */
export class SwapOrderExpiredError extends Error {
  readonly code = 'ORDER_EXPIRED';
  constructor(message = 'The order expired before it could be signed.') {
    super(message);
    this.name = 'SwapOrderExpiredError';
  }
}

/** A transaction that was sent and failed on chain, or that the execute call reported as failed. */
export class SwapExecutionError extends Error {
  readonly code = 'EXECUTE_FAILED';
  constructor(
    message: string,
    readonly providerCode: number | null,
  ) {
    super(message);
    this.name = 'SwapExecutionError';
  }
}

interface ErrorLike {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  status?: unknown;
  details?: unknown;
  providerCode?: unknown;
}

function asErrorLike(error: unknown): ErrorLike {
  return error && typeof error === 'object' ? (error as ErrorLike) : { message: String(error) };
}

const REJECTED = /reject|declin|denied|cancel|dismiss|closed|user abort/i; // read at the wallet step only
const UNAVAILABLE_CODES = new Set([
  'SIMULATION_DATA_UNAVAILABLE',
  'UPSTREAM_UNAVAILABLE',
  'UPSTREAM_RATE_LIMITED',
  'RATE_LIMITED',
  'TRADING_PAUSED',
  'NETWORK_ERROR',
  'ORDER_UNAVAILABLE',
  'INVALID_RESPONSE',
  'NETWORK_FEE_TOO_HIGH',
  'EXECUTE_PROVIDER_REJECTED',
  'EXECUTE_PROVIDER_INVALID',
  'DUPLICATE_EXECUTION',
]);
// Quote failures that mean there is no route for this pair or amount.
const NO_ROUTE_CODES = new Set(['ORDER_BELOW_MINIMUM', 'ORDER_BUILD_FAILED', 'ORDER_PROVIDER_INVALID', 'TOKEN_ACCOUNT_REQUIRED']);
const SLIPPAGE_ON_CHAIN = /\b6001\b|0x1771|slippage/i;
const NO_SOL_ON_CHAIN = /InsufficientFundsFor(Fee|Rent)|insufficient lamports/i;

function chainErrorKind(error: unknown): SwapFailureKind {
  let text = '';
  try {
    text = typeof error === 'string' ? error : JSON.stringify(error) ?? '';
  } catch {
    text = String(error);
  }
  if (NO_SOL_ON_CHAIN.test(text)) return 'no-sol';
  if (SLIPPAGE_ON_CHAIN.test(text)) return 'slippage';
  return 'other';
}

/** True when a quote failed because there is no route for this pair or amount. */
export function isNoRouteError(error: unknown): boolean {
  const { code, status, message } = asErrorLike(error);
  if (typeof code === 'string' && NO_ROUTE_CODES.has(code)) return true;
  return code === 'UPSTREAM_UNAVAILABLE' && typeof message === 'string' && /\(4\d\d\)/.test(message) && status !== 429;
}

/**
 * Reduce any failure to a plain kind. `stage` matters for one case only: at the
 * wallet step, a closed or rejected popup is "rejected" (back to ready, no text).
 */
export function describeSwapError(
  error: unknown,
  stage: 'quote' | 'build' | 'sign' | 'send' = 'build',
): PlainSwapError {
  const { code, status, message, details, providerCode } = asErrorLike(error);
  if (stage === 'sign' && (code === 4001 || (typeof message === 'string' && REJECTED.test(message))))
    return plainSwapError('rejected');
  if (stage === 'quote' && isNoRouteError(error)) return plainSwapError('no-route');
  if (code === 'INSUFFICIENT_SOL_FOR_FEES') return plainSwapError('no-sol');
  if (code === 'SIMULATED_OUTPUT_BELOW_MINIMUM' || code === 'PRICE_CHANGED') return plainSwapError('price-changed');
  if (code === 'ORDER_EXPIRED') return plainSwapError('order-expired');
  if (code === 'SIMULATION_FAILED') return plainSwapError(chainErrorKind((details as { err?: unknown } | undefined)?.err));
  if (code === 'EXECUTE_FAILED') {
    return plainSwapError(chainErrorKind(typeof providerCode === 'number' ? `code ${providerCode}` : message));
  }
  if (typeof code === 'string' && UNAVAILABLE_CODES.has(code)) return plainSwapError('unavailable');
  if (typeof status === 'number' && status >= 500) return plainSwapError('unavailable');
  return plainSwapError('other');
}

/** The technical side of a failure goes to the console only, never to the screen. */
export function warnSwapError(step: string, error: unknown): void {
  const { name, code, message, status, details } = asErrorLike(error);
  console.warn(`[swap] ${step} failed`, { name, code, status, message, details });
}
