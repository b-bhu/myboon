/**
 * useWalletSummary — the one shared wallet summary behind every Wallet screen
 * (issues #767, #1137).
 *
 * Calls `GET /wallet/summary?solana=&evm=` (issue #725) and returns the typed
 * `WalletSummary` plus loading, error and a `retry`. Turn the response into
 * per-app ok/stale/unavailable/not_connected states with
 * ./wallet-summary.mapping — `evm` is the Polymarket deposit wallet address
 * (#729), `solana` the Solana address behind phoenix/pacifica/meteora/spot.
 *
 * #1137: the request and its result live in ./wallet-summary.store, one
 * record per address pair (`solana|evm`) at module level. Home, the app view,
 * the Spot token list, Move and Send all read that one record when they load
 * the same pair, so totals agree everywhere, at most one request per pair is
 * in flight, and one `retry` — or a confirmed send, swap or move (the
 * wallet-changed signal in ./wallet.refresh) — refetches for every screen.
 *
 * Trust rule (docs/design/wallet.html at commit 37e0a51): a failed refresh
 * never blanks a value already shown — when a refresh fails, the previous
 * summary stays in `summary` and only `error` and `loading` change, so the
 * screen can show it as stale instead of empty. When both addresses are
 * absent there is nothing to fetch: no call, no error.
 *
 * #780: a failing answer also carries `errorStatus` — the HTTP status when
 * the server answered, null for a network failure or timeout. Only 404
 * (endpoint not deployed) lets the screen stand in sample data.
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { WalletSummary } from '@myboon/shared/wallet-summary';
import { walletSummaryPairKey, walletSummaryStore } from './wallet-summary.store';

export interface UseWalletSummaryResult {
  /** Last successful server response; kept (not blanked) on a failed refresh. */
  summary: WalletSummary | null;
  loading: boolean;
  error: string | null;
  /** HTTP status when the server answered the failing request (#780): only
   *  404 means the endpoint isn't deployed yet; null for a network failure
   *  or timeout. Set with `error`, cleared with it. */
  errorStatus: number | null;
  /** Refetch the summary; the held summary stays visible while this runs. */
  retry: () => void;
}

export function useWalletSummary(solana: string | null, evm: string | null): UseWalletSummaryResult {
  // One record per address pair, shared at module level (#1137): every screen
  // with the same pair sees the same summary, loading, error and errorStatus.
  const pairKey = walletSummaryPairKey(solana, evm);
  const record = useSyncExternalStore(
    useCallback(
      (onStoreChange: () => void) => walletSummaryStore.subscribe(pairKey, onStoreChange),
      [pairKey],
    ),
    useCallback(() => walletSummaryStore.get(pairKey), [pairKey]),
  );

  // Mount and identity change read the shared record: an in-flight request is
  // shared, a fresh answer (the server's 15 s cache, #764) is reused,
  // otherwise one request starts. The record itself is the identity rule — a
  // value from one address pair never travels to another pair's record, so a
  // changed address shows its own record cleared before its fetch.
  useEffect(() => {
    walletSummaryStore.request(pairKey, solana, evm);
  }, [pairKey, solana, evm]);

  // Refetches for every screen of this pair: pull-to-refresh, a per-app Retry
  // and Send's post-send refetch all land on the same shared record.
  const retry = useCallback(() => {
    walletSummaryStore.retry(pairKey, solana, evm);
  }, [pairKey, solana, evm]);

  return { summary: record.summary, loading: record.loading, error: record.error, errorStatus: record.errorStatus, retry };
}
