import type { Connection } from '@solana/web3.js';

/**
 * What the chain says about one submitted swap signature. The watch answers as
 * soon as Solana can: `confirmed` once the cluster confirms the signature,
 * `failed` (with the chain's own reason) when it shows in an error, and
 * `expired` when the signature never appeared while the order's block height
 * ran past its last valid one, so it can no longer land and nothing was
 * spent. `unsettled` means no definite answer yet: the watch hit its deadline,
 * stopped, or could not read the chain; the caller keeps its own recovery.
 */
export type SwapSignatureOutcome =
  | { readonly kind: 'confirmed' }
  | { readonly kind: 'failed'; readonly reason: string | null }
  | { readonly kind: 'expired' }
  | { readonly kind: 'unsettled' };

/** The one status row for the signature, as `getSignatureStatuses` reports it. */
export interface SwapSignatureStatusLike {
  readonly err?: unknown;
  readonly confirmationStatus?: string | null;
}

export interface SwapSignatureDecisionInput {
  readonly status: SwapSignatureStatusLike | null | undefined;
  readonly blockHeight: string | number | bigint | null | undefined;
  readonly lastValidBlockHeight: string | number | bigint | null | undefined;
}

const SETTLED_CONFIRMATIONS = new Set(['confirmed', 'finalized']);

function asBlockHeight(value: string | number | bigint | null | undefined): bigint | null {
  if (value === null || value === undefined) return null;
  try {
    const height = BigInt(value);
    // Heights are unsigned counters; a negative one is garbage, not an expiry.
    return height < 0n ? null : height;
  } catch {
    return null;
  }
}

/** The chain's own failure text, as far as it can be carried into one string. */
function chainFailureReason(err: unknown): string | null {
  if (err === null || err === undefined) return null;
  try {
    const printed = JSON.stringify(err);
    return printed === undefined ? String(err) : printed;
  } catch {
    return String(err);
  }
}

/**
 * The first definite answer one signature status decides. A failed transaction
 * or a confirmed one settles from the status itself; with no status at all,
 * an order whose block height is past `lastValidBlockHeight` (the same rule
 * `isPendingSwapExpired` uses) can no longer land, so it has failed and spent
 * nothing. Anything else — including a status that is only `processed` and a
 * transaction already seen on chain — stays open for the next read.
 */
export function decideSwapSignatureOutcome({
  status,
  blockHeight,
  lastValidBlockHeight,
}: SwapSignatureDecisionInput): SwapSignatureOutcome {
  if (status && status.err) return { kind: 'failed', reason: chainFailureReason(status.err) };
  if (status && SETTLED_CONFIRMATIONS.has(status.confirmationStatus ?? '')) return { kind: 'confirmed' };
  const height = asBlockHeight(blockHeight);
  const expiresAt = asBlockHeight(lastValidBlockHeight);
  if (!status && height !== null && expiresAt !== null && height > expiresAt) return { kind: 'expired' };
  return { kind: 'unsettled' };
}

export interface SwapSignatureWatchDependencies {
  connection: Pick<Connection, 'getSignatureStatuses' | 'getBlockHeight'>;
  signature: string;
  /** The order's expiry; `null` means the expired check never applies. */
  lastValidBlockHeight: string | null;
  /** A signature status is read again this often. */
  intervalMs?: number;
  /** The watch gives up with no verdict this long after it started. */
  timeoutMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface SwapSignatureWatch {
  /** All watches resolve exactly once; `unsettled` when nothing was definite. */
  outcome(): Promise<SwapSignatureOutcome>;
  /** The verdict the watch has already reached, read without waiting, or null. */
  peek(): SwapSignatureOutcome | null;
  /** Ends the polling at once; the outcome promise then resolves `unsettled`. */
  stop(): void;
}

/**
 * Watches the chain for one signature beside the caller's own work, reading it
 * every `intervalMs` with transaction-history search until the cluster gives a
 * definite answer, the order expires, the watch is stopped, or its deadline
 * passes. A status read that fails ends the watch: it is not a verdict, and
 * whatever recovery the caller keeps on file continues checking.
 */
export function createSwapSignatureWatch({
  connection,
  signature,
  lastValidBlockHeight,
  intervalMs = 1_500,
  timeoutMs = 20_000,
  now = Date.now,
  sleep,
}: SwapSignatureWatchDependencies): SwapSignatureWatch {
  let stopped = false;
  let observed: SwapSignatureOutcome | null = null;
  let resolveOutcome!: (outcome: SwapSignatureOutcome) => void;
  const outcomePromise = new Promise<SwapSignatureOutcome>((yes) => {
    resolveOutcome = yes;
  });
  // The default sleep is cancellable, so stop() clears the pending timer
  // instead of leaving one up to an interval long behind.
  let wake: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const sleepFor: (ms: number) => Promise<void> =
    sleep ??
    ((ms) =>
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          timer = null;
          wake = null;
          resolve();
        }, ms);
        wake = resolve;
      }));
  const settleOutcome = (outcome: SwapSignatureOutcome) => {
    if (outcome.kind !== 'unsettled' && !observed) observed = outcome;
    resolveOutcome(outcome);
  };
  void (async () => {
    const deadline = now() + timeoutMs;
    for (;;) {
      if (stopped) {
        settleOutcome({ kind: 'unsettled' });
        return;
      }
      let status: SwapSignatureStatusLike | null;
      try {
        status =
          (await connection.getSignatureStatuses([signature], { searchTransactionHistory: true }))
            .value[0] ?? null;
      } catch {
        settleOutcome({ kind: 'unsettled' });
        return;
      }
      let blockHeight: number | null;
      try {
        blockHeight = await connection.getBlockHeight('confirmed');
      } catch {
        blockHeight = null;
      }
      const outcome = decideSwapSignatureOutcome({ status, blockHeight, lastValidBlockHeight });
      if (outcome.kind !== 'unsettled') {
        settleOutcome(outcome);
        return;
      }
      // One poll always runs, even against a zero deadline; after it, the
      // watch keeps only what still fits before the timeout.
      if (stopped || now() + intervalMs >= deadline) {
        settleOutcome({ kind: 'unsettled' });
        return;
      }
      await sleepFor(intervalMs);
    }
  })();
  return {
    outcome: () => outcomePromise,
    peek: () => observed,
    stop: () => {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (wake) {
        const wakeNow = wake;
        wake = null;
        wakeNow();
      }
    },
  };
}
