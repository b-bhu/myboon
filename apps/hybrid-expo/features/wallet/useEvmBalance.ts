/**
 * useEvmBalance — Polymarket collateral held at the current deposit wallet.
 *
 * Reads through the active mobile-owned Polymarket SecureClient. When Polymarket
 * has not been restored in this process there is deliberately no server-side
 * session fallback, so the value remains unknown.
 *
 * Unknown amounts stay null. Only a measured zero displays as zero.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Outcome } from './wallet-summary.store';
import type { SecureClient } from '@polymarket/client';
import { fetchClobBalance } from '@/features/polymarket/polymarket.api';

function normalized(address: string | null | undefined) {
  return address?.trim().toLowerCase();
}

export function useEvmBalance(
  ownerAddress: string | null,
  secureClient: SecureClient | null,
  tradingAddress: string | null,
): {
  balanceUsd: number | null;
  refresh: () => void;
  refreshManual?: () => Promise<Outcome>;
  error: boolean;
  loading: boolean;
  retry?: () => void;
} {
  const owner = normalized(ownerAddress);
  const deposit = normalized(tradingAddress);
  const account = secureClient?.account;
  const client = owner && deposit && owner !== deposit && account?.walletType === 3 &&
    normalized(account.signer) === owner && normalized(account.wallet) === deposit
    ? secureClient
    : null;
  const [nonce, setNonce] = useState(0);
  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  // A new key hides the previous result during render, before effect cleanup.
  // Compare by identity so reconnecting the very same client starts empty too.
  const request = useMemo(
    () => client && { client, key: { owner, deposit, nonce } },
    [client, owner, deposit, nonce],
  );
  const [result, setResult] = useState<{ key: object; balanceUsd: number } | null>(null);
  const [status, setStatus] = useState<{ key: object; loading: boolean; error: boolean } | null>(null);

  const current = useRef<typeof request>(null);
  const pending = useRef<{ promise: Promise<Outcome>; cancel: () => void } | null>(null);
  useLayoutEffect(() => {
    current.current = request;
    return () => {
      current.current = null;
      pending.current?.cancel();
      pending.current = null;
    };
  }, [request]);

  const refreshManual = useCallback((): Promise<Outcome> => {
    if (!request || current.current !== request) return Promise.resolve('cancelled');
    if (pending.current) return pending.current.promise;
    let finish!: (outcome: Outcome) => void;
    const promise = new Promise<Outcome>((resolve) => { finish = resolve; });
    const read = { promise, cancel: () => finish('cancelled') };
    pending.current = read;
    setStatus((previous) => ({
      key: request.key,
      loading: true,
      error: previous?.key === request.key && previous.error,
    }));
    const settle = (outcome: Outcome) => {
      if (pending.current !== read || current.current !== request) return;
      setStatus({ key: request.key, loading: false, error: outcome !== 'success' });
      finish(outcome);
    };
    void (async () => {
      try {
        const cash = await fetchClobBalance(request.client);
        if (pending.current !== read) return;
        if (cash && Number.isFinite(cash.balance)) {
          setResult({ key: request.key, balanceUsd: cash.balance });
          settle('success');
        } else {
          settle('failure');
        }
      } catch (error) {
        const name = (error as { name?: string } | null)?.name;
        settle(name === 'TimeoutError' ? 'timeout' : name === 'AbortError' ? 'cancelled' : 'failure');
      } finally {
        if (pending.current === read) pending.current = null;
      }
    })();
    return promise;
  }, [request]);

  useEffect(() => {
    if (request) void refreshManual();
  }, [request, refreshManual]);

  const retry = useCallback(() => { void refreshManual(); }, [refreshManual]);
  const visibleStatus = status && status.key === request?.key ? status : null;
  return {
    balanceUsd: result && result.key === request?.key ? result.balanceUsd : null,
    refresh,
    error: visibleStatus?.error ?? false,
    loading: visibleStatus?.loading ?? false,
    ...(request ? { refreshManual, retry } : {}),
  };
}
