/**
 * useMeteoraPoolsMeta — fee tier, current price and token symbols per
 * pool for the Meteora positions view (issue #1156).
 *
 * The list counterpart of `useMeteoraPool` (which handles one address for
 * the Manage sheet): wraps `meteoraClient.getPool` and hands the view a
 * Map keyed by pool address, one call per distinct address. Addresses
 * already held or in flight are never asked again, so the same pool is
 * fetched once even as the positions list reloads.
 *
 * A pool whose call is still running — or that failed — is simply absent
 * from the Map: the view shows only the "{n} pos" header line, the bar has
 * no marker and no why line (#1156). No retry control is added; if a later
 * positions load introduces a new pool address, that address is fetched
 * once. Meteora's own data-client cache covers repeats beyond that.
 */

import { useEffect, useRef, useState } from 'react';

import { meteoraClient } from '@/features/meteora/meteora.client';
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

const EMPTY: ReadonlyMap<string, MeteoraPoolMeta> = new Map();

export function useMeteoraPoolsMeta(addresses: readonly string[]): ReadonlyMap<string, MeteoraPoolMeta> {
  const [metas, setMetas] = useState<ReadonlyMap<string, MeteoraPoolMeta>>(EMPTY);
  const heldRef = useRef<Set<string>>(new Set());
  const flightRef = useRef<Set<string>>(new Set());

  // The effect keys on the address set itself, not on the caller's array
  // identity — the view rebuilds that array every render, and only a real
  // change to the set (a pool gained or lost) may start work.
  const key = addresses.filter((address) => address.length > 0).join('\u0000');

  useEffect(() => {
    if (key === '') return undefined;
    for (const address of key.split('\u0000')) {
      if (heldRef.current.has(address) || flightRef.current.has(address)) continue;
      flightRef.current.add(address);
      meteoraClient
        .getPool(address)
        .then((result) => {
          if (result.data.address !== address || result.freshness.state === 'stale') return;
          // Pool facts are address-keyed global data: a landing that races
          // a set change is still true for this address, so it always
          // arrives — a dropped success here would leave that pool's meta
          // missing with nothing to fill it later.
          heldRef.current.add(address);
          setMetas((prev) =>
            prev.has(address) ? prev : new Map(prev).set(address, toMeteoraPoolMeta(result.data)),
          );
        })
        .catch(() => {
          // Failure keeps the address absent: "{n} pos" only, no marker,
          // no why line. No retry control (#1156).
        })
        .finally(() => {
          flightRef.current.delete(address);
        });
    }
    return undefined;
  }, [key]);

  return metas;
}
