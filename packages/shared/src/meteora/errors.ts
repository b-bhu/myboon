export type MeteoraErrorCode =
  | 'INVALID_ARGUMENT'
  | 'INVALID_AMOUNT'
  | 'INVALID_ADDRESS'
  | 'EMPTY_AMOUNT'
  | 'AMOUNT_FORMAT_INVALID'
  | 'AMOUNT_NOT_POSITIVE'
  | 'AMOUNT_PRECISION_EXCEEDED'
  | 'AMOUNT_OVERFLOW'
  | 'AMOUNT_BELOW_MINIMUM'
  | 'INSUFFICIENT_TOKEN_BALANCE'
  | 'INSUFFICIENT_SOL'
  | 'INVALID_DEPOSIT_COMBINATION'
  | 'INVALID_RANGE'
  | 'RANGE_SIDE_INVALID'
  | 'RANGE_ADJUSTED'
  | 'RANGE_TOO_WIDE'
  | 'PRESET_UNAVAILABLE'
  | 'INVALID_LIMIT_ORDER'
  | 'PREVIEW_EXPIRED'
  | 'PREVIEW_INPUT_CHANGED'
  | 'POOL_STATE_CHANGED'
  | 'POOL_STALE'
  | 'POOL_NOT_SUPPORTED'
  | 'PRICE_MOVED'
  | 'TOKEN_NOT_IN_POOL'
  | 'ZAP_UNAVAILABLE'
  | 'ZAP_QUOTE_EXPIRED'
  | 'ZAP_PRICE_IMPACT_TOO_HIGH'
  | 'LIMIT_ORDER_UNSUPPORTED'
  | 'WALLET_REQUIRED'
  | 'WALLET_UNSUPPORTED'
  | 'SIMULATION_FAILED'
  | 'WALLET_REJECTED'
  | 'BLOCKHASH_EXPIRED'
  | 'ONCHAIN_FAILED'
  | 'CONFIRMATION_UNKNOWN'
  | 'PARTIALLY_COMPLETE'
  | 'POOL_NOT_APPROVED'
  | 'RPC_NOT_CONFIGURED'
  | 'UPSTREAM_RATE_LIMITED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'UPSTREAM_RESPONSE_INVALID'
  | 'SDK_ERROR'

export class MeteoraClientError extends Error {
  constructor(
    public readonly code: MeteoraErrorCode,
    message: string,
    public readonly status: number | null = null,
    public readonly cause?: unknown,
  ) {
    super(message)
    this.name = 'MeteoraClientError'
  }
}

/** Keep validation feedback, but do not render RPC payloads or account addresses.
 * web3.js wraps getAccountInfo errors in a plain Error and drops their cause.
 */
export function meteoraPreparationErrorMessage(
  error: unknown,
  fallback = 'Unable to prepare preview. Try again.',
): string {
  let current = error
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    if ((current instanceof MeteoraClientError && current.code.startsWith('UPSTREAM_'))
      || /failed to get info (?:about|for) account|Solana data is temporarily unavailable|\b(?:429|502|503|504)\b.*(?:gateway|unavailable|requests)|network request failed|failed to fetch/i.test(current.message)) {
      return 'Solana account data is temporarily unavailable. Retry the preview.'
    }
    current = current.cause
  }
  return error instanceof Error && error.message ? error.message : fallback
}
