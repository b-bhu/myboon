import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { meteoraClient } from '@/features/meteora/meteora.client';
import { MeteoraDataApiClient } from '@myboon/shared/meteora/data-api';
import type { MeteoraPoolDetail } from '@myboon/shared/meteora';
import type { MeteoraPoolMeta } from './meteora-positions-view';

/** The facts the view reads off one pool detail. */
function toMeteoraPoolMeta(detail: MeteoraPoolDetail): MeteoraPoolMeta {
  return {
    base: detail.tokenX.address,
    baseDecimals: detail.tokenX.decimals,
    quoteDecimals: detail.tokenY.decimals,
    quote: detail.tokenY.address,
    baseFeePct: detail.baseFeePct ?? null,
    currentPrice: detail.currentPrice ?? null,
    tokenXSymbol: detail.tokenX.symbol,
    tokenYSymbol: detail.tokenY.symbol,
  };
}

export type PoolDetailStatus = { state: 'loading' } | { state: 'failed'; retry: () => void };

/** The Positions tab (#1156) omits unavailable markers and has no retry control. */
export function useMeteoraPoolsMeta(addresses: readonly string[]) {
  return useMeteoraDrawerMeta(addresses).meta;
}

/** Pool names and fee details can reflow a card even after positions settle. */
export function useMeteoraDrawerMeta(addresses: readonly string[]) {
  const { meta, status } = usePoolDetails(addresses);
  return { meta, loading: status?.state === 'loading' };
}

/** Only the asset split needs strict token identity and an explicit recovery path. */
export function useMeteoraSplitDetails(addresses: readonly string[], owner: string) {
  return usePoolDetails(addresses, owner);
}

function usePoolDetails(addresses: readonly string[], owner?: string) {
  const strict = owner !== undefined;
  const key = JSON.stringify([...new Set(addresses.filter(Boolean))].sort());
  const required = useMemo(() => JSON.parse(key) as string[], [key]);
  const [meta, setMeta] = useState<ReadonlyMap<string, MeteoraPoolMeta>>(new Map());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const pending = useRef(new Map<string, symbol>());
  const previousOwner = useRef(owner);

  useLayoutEffect(() => {
    // Successful public facts survive navigation. Failures and pending readers
    // belong only to the visit that still needs them.
    const changed = previousOwner.current !== owner;
    previousOwner.current = owner;
    for (const address of pending.current.keys()) {
      if (changed || !required.includes(address)) pending.current.delete(address);
    }
    setFailed((prev) => {
      const remaining = [...prev].filter((address) => !changed && required.includes(address));
      return remaining.length === prev.size ? prev : new Set(remaining);
    });
  }, [owner, required]);

  const read = useCallback(async (address: string, client: MeteoraDataApiClient) => {
    if (pending.current.has(address)) return;
    const request = Symbol();
    pending.current.set(address, request);
    try {
      const { data, freshness } = await client.getPool(address, { requireTokenIdentity: strict });
      if (pending.current.get(address) !== request) return;
      if (data.address !== address || !data.approvedByMeteora ||
          (freshness.state !== 'live' && freshness.state !== 'fresh')) {
        throw new Error('Unusable pool details');
      }
      const value = toMeteoraPoolMeta(data);
      setMeta((prev) => new Map(prev).set(address, value));
    } catch {
      if (pending.current.get(address) === request) setFailed((prev) => new Set(prev).add(address));
    } finally {
      if (pending.current.get(address) === request) pending.current.delete(address);
    }
  }, [strict]);

  useEffect(() => {
    for (const address of required) {
      if (!meta.has(address) && !failed.has(address)) void read(address, meteoraClient);
    }
  }, [owner, required, meta, failed, read]);

  const missing = required.filter((address) => !meta.has(address));
  const loading = missing.some((address) => !failed.has(address));
  const currentRetry = useRef<(() => void) | null>(null);
  // A retained press must not cross an owner, lens or pool-set change. Consume
  // the callback immediately so two taps in one frame start only one batch.
  const retry = useCallback(() => {
    if (!owner || currentRetry.current !== retry) return;
    currentRetry.current = null;
    const client = new MeteoraDataApiClient();
    const batch = required.filter((address) => failed.has(address));
    setFailed((prev) => {
      const remaining = new Set(prev);
      for (const address of batch) remaining.delete(address);
      return remaining;
    });
    for (const address of batch) void read(address, client);
  }, [owner, required, failed, read]);

  useLayoutEffect(() => {
    currentRetry.current = retry;
    return () => { currentRetry.current = null; };
  }, [retry]);

  const status: PoolDetailStatus | undefined = loading
    ? { state: 'loading' }
    : missing.length ? { state: 'failed', retry } : undefined;
  return { meta, status };
}
