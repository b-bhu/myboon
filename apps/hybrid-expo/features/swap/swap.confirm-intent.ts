export type SwapConfirmIntent = {
  walletSession: string | null;
  walletAddress: string | null;
  inputMint: string;
  outputMint: string;
  amount: string | null;
  draft: string;
  quoteId: string | null;
  quotedInput: string | null;
  quotedOutput: string | null;
  minimumOutput: string | null;
  expiresAt: string | null;
  slippageBps: number | undefined;
  route: readonly { label: string; percent: number }[] | null;
};

/** Identifies the exact quote and wallet context a confirmation hold may submit. */
export function swapConfirmIntentKey(intent: SwapConfirmIntent): string {
  return JSON.stringify([
    intent.walletSession,
    intent.walletAddress,
    intent.inputMint,
    intent.outputMint,
    intent.amount,
    intent.draft,
    intent.quoteId,
    intent.quotedInput,
    intent.quotedOutput,
    intent.minimumOutput,
    intent.expiresAt,
    intent.slippageBps ?? null,
    intent.route,
  ]);
}

export function eligibleSwapBalanceAtomic(
  balance: string | undefined,
  inputMint: string,
  solMint: string,
  solFeeReserveAtomic: bigint,
): string | undefined {
  if (!balance || !/^\d+$/.test(balance)) return undefined;
  if (inputMint !== solMint) return balance;
  const raw = BigInt(balance);
  return (raw > solFeeReserveAtomic ? raw - solFeeReserveAtomic : 0n).toString();
}
