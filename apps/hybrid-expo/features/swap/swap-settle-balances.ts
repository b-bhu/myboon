/**
 * What a confirmed transaction shows on chain about the wallet's part in it.
 * The parse is pure: it reads the transaction's before and after balances and
 * answers the wallet's balance for the two swapped tokens right after the
 * transaction, plus the amount the chain shows the receive token rose by. A
 * missing account for either swapped token fails the whole read — the caller
 * then keeps the server's receipt amount and its balance polling.
 */

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const ATOMIC = /^\d+$/;

/** One token-balance row, as a confirmed transaction's meta reports it. */
export interface SettledTokenBalanceRowLike {
  readonly accountIndex?: number;
  readonly mint: string;
  /** The token account's owner; rows without it cannot be attributed to a wallet. */
  readonly owner?: string | null;
  readonly uiTokenAmount?: { readonly amount?: string | null } | null;
}

/** The slice of a confirmed transaction the settled balances read from. */
export interface SwapConfirmedTransactionLike {
  readonly transaction?: {
    readonly message?: {
      readonly accountKeys?: readonly ({ toBase58(): string } | string)[];
    };
  } | null;
  readonly meta?: {
    readonly preBalances?: readonly number[] | null;
    readonly postBalances?: readonly number[] | null;
    readonly preTokenBalances?: readonly SettledTokenBalanceRowLike[] | null;
    readonly postTokenBalances?: readonly SettledTokenBalanceRowLike[] | null;
  } | null;
}

export interface SwapSettledBalancesRequest {
  readonly inputMint: string;
  readonly outputMint: string;
  readonly walletAddress: string;
}

export interface SwapSettledBalances {
  /** The two swapped mints → the wallet's atomic balance right after the transaction. */
  readonly balances: Record<string, string>;
  /** What the receive token rose by, atomic, or `'0'` when fees ate its rise. */
  readonly receivedAtomic: string;
}

function walletBalancesByMint(
  rows: readonly SettledTokenBalanceRowLike[] | null | undefined,
  walletAddress: string,
): Map<string, string> {
  const balances = new Map<string, string>();
  if (!rows) return balances;
  for (const row of rows) {
    if (row.owner !== walletAddress) continue;
    const amount = row.uiTokenAmount?.amount;
    if (!amount || !ATOMIC.test(amount)) continue;
    const mint = row.mint;
    const total = (BigInt(balances.get(mint) ?? '0') + BigInt(amount)).toString();
    balances.set(mint, total);
  }
  return balances;
}

function accountIndexOfOwner(transactionLike: SwapConfirmedTransactionLike, walletAddress: string): number | null {
  const accountKeys = transactionLike.transaction?.message?.accountKeys;
  if (!accountKeys) return null;
  const index = accountKeys.findIndex(
    (key) => (typeof key === 'string' ? key : key.toBase58()) === walletAddress,
  );
  // The wallet is often the fee payer, whose index 0 is valid — never falsy-mapped.
  return index >= 0 ? index : null;
}

function walletLamports(
  transactionLike: SwapConfirmedTransactionLike,
  walletIndex: number | null,
  balances: readonly number[] | null | undefined,
): string | null {
  if (walletIndex === null) return null;
  const lamports = balances?.[walletIndex];
  if (lamports === undefined || !Number.isSafeInteger(lamports) || lamports < 0) return null;
  return String(lamports);
}

function receivedDelta(
  after: string,
  before: string | null,
): string {
  const delta = BigInt(after) - BigInt(before ?? '0');
  // Fees can eat a tiny transfer, as they can for SOL; the receipt never shows below zero.
  return delta < 0n ? '0' : delta.toString();
}

/**
 * The wallet's post-swap balances for the two swapped tokens and the receive
 * amount the chain shows, or null when the transaction's own records do not
 * account for both sides (native SOL is read from its lamport balances, other
 * mints from their token-account rows owned by the wallet).
 */
export function settledSwapBalancesFromTransaction(
  transactionLike: SwapConfirmedTransactionLike,
  { inputMint, outputMint, walletAddress }: SwapSettledBalancesRequest,
): SwapSettledBalances | null {
  const preRows = walletBalancesByMint(transactionLike.meta?.preTokenBalances, walletAddress);
  const postRows = walletBalancesByMint(transactionLike.meta?.postTokenBalances, walletAddress);
  const walletIndex =
    inputMint === SOL_MINT || outputMint === SOL_MINT
      ? accountIndexOfOwner(transactionLike, walletAddress)
      : null;
  const balances: Record<string, string> = {};
  let receivedAtomic: string | null = null;
  for (const mint of [inputMint, outputMint]) {
    const isReceive = mint === outputMint;
    let after: string | null;
    let before: string | null = null;
    if (mint === SOL_MINT) {
      after = walletLamports(transactionLike, walletIndex, transactionLike.meta?.postBalances);
      before = walletLamports(transactionLike, walletIndex, transactionLike.meta?.preBalances);
    } else {
      after = postRows.get(mint) ?? null;
      before = preRows.get(mint) ?? null;
    }
    if (after === null) return null;
    balances[mint] = after;
    if (isReceive) receivedAtomic = receivedDelta(after, before);
  }
  return { balances, receivedAtomic: receivedAtomic ?? '0' };
}
