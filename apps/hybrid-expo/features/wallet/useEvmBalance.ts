/**
 * useEvmBalance — Polymarket collateral held at the current deposit wallet.
 *
 * Reads through the active mobile-owned Polymarket SecureClient. When Polymarket
 * has not been restored in this process there is deliberately no server-side
 * session fallback, so the value remains unknown.
 *
 * Unknown amounts stay null. Only a measured zero displays as zero.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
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

  useEffect(() => {
    setResult(null);
    if (!request) return;
    let cancelled = false;
    fetchClobBalance(request.client)
      .catch(() => null)
      .then((cash) => {
        if (!cancelled && cash && Number.isFinite(cash.balance)) {
          setResult({ key: request.key, balanceUsd: cash.balance });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [request]);

  return { balanceUsd: result && result.key === request?.key ? result.balanceUsd : null, refresh };
}
