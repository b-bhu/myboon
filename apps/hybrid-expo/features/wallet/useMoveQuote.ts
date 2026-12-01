/**
 * useMoveQuote — the one server call behind the Move slider (issue #814).
 *
 * Calls `POST /wallet/move/quote` (PR #783) whenever the Move amount or route
 * changes: each input change restarts a 400 ms wait, only the last input in a
 * wait sends a request, and a new input aborts the request in flight so a
 * late answer for old input is never shown. The answer is the shared
 * `WalletMoveQuoteResult` contract (`@myboon/shared/wallet-move`): `quoted`
 * with a quote, or `route_not_supported` with a plain reason. The route's
 * degraded mode — 503 `NOT_CONFIGURED`, until the Relay key lands (#811) —
 * reads as 'Move is not available right now'; HTTP 400 shows the server's
 * error text; a network failure surfaces a request error and `retry()`.
 *
 * The request body always carries `recipientAddress`: the user's address on
 * the destination chain (the Solana address when the destination is Solana,
 * the EVM / Base address when it is Base), because Relay rejects cross-chain
 * quotes whose recipient is missing or wrong-chained (#746 review). The
 * caller supplies it; this hook only refuses to send without it.
 *
 * Same-trust rule as ./useWalletSummary: a wait for a new quote or a failed
 * request never blanks a quote already shown — `status` changes to `loading`
 * or `error` and the held quote stays until an answer replaces it. Going
 * without an amount or addresses (nothing to quote) resets to `idle` and
 * clears everything; `route_not_supported` clears the held quote too (a
 * rejected route is not a price).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { apiClientSessionHeaders } from '@/lib/api-client-session';
import type { WalletMoveQuote } from '@myboon/shared/wallet-move';

const DEBOUNCE_MS = 400;
/** The route answers 503 only in degraded mode (#782), key not set until #811. */
const NOT_CONFIGURED_MESSAGE = 'Move is not available right now';
const NETWORK_FAILURE_MESSAGE = 'Move quote request failed.';
const UNUSABLE_ANSWER_MESSAGE = 'The quote answer cannot be used.';

export type UseMoveQuoteStatus = 'idle' | 'loading' | 'quoted' | 'route_not_supported' | 'error';

/** One side of the move: a Relay chain id and the currency Relay quotes (a token address or a native-currency symbol). */
export interface MoveQuoteRouteLeg {
  chainId: number
  currency: string
}

export interface MoveQuoteInput {
  source: MoveQuoteRouteLeg
  destination: MoveQuoteRouteLeg
  /** Base-unit decimal string; a missing (null/'') or zero amount sends nothing. */
  amount: string | null
  /** The user's address on the source chain; missing (null/'') sends nothing. */
  userAddress: string | null
  /**
   * The user's address on the destination chain: the Solana address when the
   * destination is Solana (`792703809`), the EVM / Base address when it is
   * Base (`8453`). Missing (null/'') sends nothing.
   */
  recipientAddress: string | null
}

export interface UseMoveQuoteResult {
  status: UseMoveQuoteStatus
  /** The held quote: set on `quoted`, kept across waits and errors, cleared on `idle` and `route_not_supported`. */
  quote: WalletMoveQuote | null
  /** The server's plain reason on `route_not_supported`. */
  reason: string | null
  error: string | null
  /** Resend the same request now (no extra 400 ms wait). */
  retry: () => void
}

/** The JSON body for `POST /wallet/move/quote` (packages/api/src/wallet-move/routes.ts). */
interface MoveQuoteRequestBody {
  source: MoveQuoteRouteLeg
  destination: MoveQuoteRouteLeg
  amount: string
  userAddress: string
  recipientAddress: string
}

const present = (value: string | null): value is string => value !== null && value.trim() !== '';
// A base-unit decimal string that is zero: '0', '00', '0.0', '0.', '.0'.
const ZERO_AMOUNT = /^0*(\.0*)?$/;

/**
 * The route's request body for the current input, or null when there is
 * nothing to quote: a missing/zero amount or a missing address sends nothing
 * and the hook returns `idle`.
 */
function quoteRequestBody(
  sourceChainId: number,
  sourceCurrency: string,
  destinationChainId: number,
  destinationCurrency: string,
  amount: string | null,
  userAddress: string | null,
  recipientAddress: string | null,
): MoveQuoteRequestBody | null {
  const trimmedAmount = amount?.trim() ?? '';
  if (trimmedAmount === '' || ZERO_AMOUNT.test(trimmedAmount)) return null;
  if (!present(userAddress) || !present(recipientAddress)) return null;
  return {
    source: { chainId: sourceChainId, currency: sourceCurrency },
    destination: { chainId: destinationChainId, currency: destinationCurrency },
    amount: trimmedAmount,
    userAddress,
    recipientAddress,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** An HTTP failure carries the server's error text when it has one. */
function readServerError(payload: unknown, status: number): string {
  const direct = isRecord(payload) ? payload.error : null;
  if (typeof direct === 'string' && direct !== '') return direct;
  return `Move quote failed (HTTP ${status}).`;
}

export function useMoveQuote(input: MoveQuoteInput): UseMoveQuoteResult {
  const [status, setStatus] = useState<UseMoveQuoteStatus>('idle');
  const [quote, setQuote] = useState<WalletMoveQuote | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const retry = useCallback(() => setRetryNonce((n) => n + 1), []);

  // Primitive input legs so the effect keys on values, not fresh objects:
  // every input change restarts the wait and aborts the old work.
  const { amount, userAddress, recipientAddress } = input;
  const sourceChainId = input.source.chainId;
  const sourceCurrency = input.source.currency;
  const destinationChainId = input.destination.chainId;
  const destinationCurrency = input.destination.currency;
  // retryNonce changed since the last effect run means `retry()` was called:
  // that run skips the wait. The ref keeps the comparison across runs.
  const retrySeen = useRef(retryNonce);

  useEffect(() => {
    const body = quoteRequestBody(
      sourceChainId,
      sourceCurrency,
      destinationChainId,
      destinationCurrency,
      amount,
      userAddress,
      recipientAddress,
    );

    if (body === null) {
      // Nothing to quote: a clean idle, with a held quote cleared so no
      // stale price is ever attached to an incomplete move.
      retrySeen.current = retryNonce;
      setStatus('idle');
      setQuote(null);
      setReason(null);
      setError(null);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const run = async (): Promise<void> => {
      try {
        const response = await fetchWithTimeout(`${resolveApiBaseUrl()}/wallet/move/quote`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            ...apiClientSessionHeaders(),
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        // The cancelled flag guards every step: a new input aborted this run,
        // so no state may move after its cleanup — least of all the body.
        if (cancelled) return;
        const payload = await response.json().catch(() => null) as unknown;
        if (cancelled) return;
        setError(null);
        if (!response.ok) {
          // The route's only 503 is NOT_CONFIGURED: degraded mode reads the
          // same plain text everywhere.
          setStatus('error');
          setError(response.status === 503 ? NOT_CONFIGURED_MESSAGE : readServerError(payload, response.status));
          return;
        }
        if (isRecord(payload) && payload.result === 'quoted' && isRecord(payload.quote)) {
          setStatus('quoted');
          setQuote(payload.quote as unknown as WalletMoveQuote);
          setReason(null);
          return;
        }
        if (isRecord(payload) && payload.result === 'route_not_supported' && typeof payload.reason === 'string') {
          setStatus('route_not_supported');
          setReason(payload.reason);
          setQuote(null);
          return;
        }
        setStatus('error');
        setError(UNUSABLE_ANSWER_MESSAGE);
      } catch {
        if (cancelled) return;
        setStatus('error');
        setError(NETWORK_FAILURE_MESSAGE);
      }
    };

    const isRetry = retryNonce !== retrySeen.current;
    retrySeen.current = retryNonce;

    // Holding the previous quote through the wait mirrors useWalletSummary:
    // the screen shows `status` for staleness, and a failed wait never blanks
    // a price it is already showing.
    setStatus('loading');
    setError(null);

    if (isRetry) {
      void run();
    } else {
      timer = setTimeout(() => void run(), DEBOUNCE_MS);
    }

    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
      controller.abort();
    };
  }, [sourceChainId, sourceCurrency, destinationChainId, destinationCurrency, amount, userAddress, recipientAddress, retryNonce]);

  return { status, quote, reason, error, retry };
}
