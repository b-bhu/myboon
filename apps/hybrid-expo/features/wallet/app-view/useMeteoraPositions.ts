/**
 * useMeteoraPositions — the server call behind the Meteora app view's
 * positions data (issue #901; the Positions tab that shows it is issue
 * #902).
 *
 * Calls `GET /wallet/meteora/positions?solana=` (#867) with the api session
 * headers and returns the open positions plus loading, error and a `retry`.
 * State transitions are ./meteora-positions — same trust rule as
 * useWalletSummary: a failed refresh keeps the list already shown and only
 * `error` and `loading` move, and the list stays null until the first good
 * load. A `null` solana is "no Solana address": no call, no error, no
 * positions. The request is aborted on unmount and when the address
 * changes, as useWalletSummary does.
 */

import { fillPositionDetails } from '@/features/meteora/meteora.all-positions';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { apiClientSessionHeaders } from '@/lib/api-client-session';
import { subscribeWalletDataChanged } from '@/features/wallet/wallet.refresh';
import { meteoraPositionSync, positionRefreshDelays, type PortfolioPosition } from '@/features/meteora/meteora.position-sync';
import type {
  MeteoraPositionsResponse,
} from '@myboon/shared/wallet-summary';
import {
  applyMeteoraPositionsResponse,
  meteoraPositionsUrl,
  type MeteoraPositionsState,
} from './meteora-positions';

export interface UseMeteoraPositionsResult {
  /** Open positions from the last good load; null before the first one. A failed refresh keeps the previous list. */
  positions: PortfolioPosition[] | null;
  /** Pools behind the held list; 0 before the first good load. */
  totalPools: number;
  /** True when pools sit beyond what the held response returned. */
  hasMore: boolean;
  updating: boolean;
  delayed: boolean;
  loading: boolean;
  error: string | null;
  /** One new request for the same solana; the held list stays while it runs. */
  retry: () => void;
}

/** No load yet — also the reset shape for a changed address. */
const INITIAL_STATE: MeteoraPositionsState = { positions: null, totalPools: 0, hasMore: false, error: null };

export function useMeteoraPositions(solana: string | null, includeDetails = false): UseMeteoraPositionsResult {
  const [state, setState] = useState<MeteoraPositionsState>(INITIAL_STATE);
  const [loading, setLoading] = useState<boolean>(solana !== null);
  const [delayed, setDelayed] = useState(false);
  const [nonce, setNonce] = useState(0);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  useEffect(() => solana ? subscribeWalletDataChanged(retry) : undefined, [solana, retry]);

  // An address is only ever true for itself. Changing it resets the held
  // list before the next fetch replaces it, so one address's positions are
  // never shown against another.
  const identityKey = solana ?? '';
  const identityRef = useRef(identityKey);

  useEffect(() => {
    const identityChanged = identityRef.current !== identityKey;
    identityRef.current = identityKey;

    if (!solana) {
      setState(INITIAL_STATE);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    if (identityChanged) setState(INITIAL_STATE);
    setDelayed(false);
    setLoading(true);

    const url = meteoraPositionsUrl(resolveApiBaseUrl(), solana);
    if (!url) {
      // Unreachable above (solana is set), but keeps the types honest.
      setLoading(false);
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule(attempt: number) {
      const delay = positionRefreshDelays[attempt];
      if (delay !== undefined) timer = setTimeout(() => void load(attempt + 1), delay);
    }
    const load = (attempt: number) => fetchWithTimeout(url, {
      headers: { Accept: 'application/json', ...apiClientSessionHeaders() },
      signal: controller.signal,
    })
      .then(async (response) => {
        // Read the body even on a failure: its `error` text is the one the
        // hook shows. A non-2xx body has no `status`, so the helper reads it
        // as the failed refresh it is.
        const payload: unknown = await response.json().catch(() => null);
        if (cancelled) return;
        if (response.status === 502 && attempt === 0) {
          timer = setTimeout(() => void load(1), positionRefreshDelays[0]);
          return;
        }
        const shaped = payload && typeof payload === 'object' ? (payload as MeteoraPositionsResponse) : null;
        if (!response.ok && shaped?.status === 'ok') throw new Error('Position refresh failed');
        if (shaped?.status === 'ok') {
          // The wallet summary can be complete but still predate the signature.
          const missing = meteoraPositionSync.missingRows(solana, shaped.positions);
          if (includeDetails && (missing.length || shaped.positions.some(row => meteoraPositionSync.needsUpdate(solana, row)))) {
            // A slow supplemental pool read must not hold the whole wallet.
            // The render overlay still masks each unverified balance.
            setState(prev => applyMeteoraPositionsResponse(prev, shaped));
            setLoading(false);
          }
          const rows = includeDetails ? await fillPositionDetails(shaped.positions, solana, controller.signal,
            row => meteoraPositionSync.needsUpdate(solana, row),
            missing) : shaped.positions;
          if (cancelled) return;
          const { visible, pending, updating } = meteoraPositionSync.portfolio(solana, null, rows, true, shaped.positions);
          // Delayed indexing affects this row only. A wallet-level error
          // disables unrelated positions and can interrupt another approval.
          setDelayed(updating && attempt >= positionRefreshDelays.length);
          setState(prev => applyMeteoraPositionsResponse(prev, { ...shaped, positions: visible }));
          if (pending) schedule(attempt);
        } else {
          setState((prev) => applyMeteoraPositionsResponse(prev, shaped));
          if (meteoraPositionSync.hasRecentChange(solana)) schedule(attempt);
        }
      })
      .catch(() => {
        // Network failure, timeout or abort: no body at all.
        if (cancelled) return;
        setState((prev) => applyMeteoraPositionsResponse(prev, null));
        if (meteoraPositionSync.hasRecentChange(solana)) schedule(attempt);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    void load(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [identityKey, nonce, solana, includeDetails]);

  if (identityRef.current !== identityKey) return { ...INITIAL_STATE, updating: false, delayed: false, loading: !!solana, retry };
  // Overlay during rendering so a navigation or wallet notification never
  // paints a pre-confirmation balance while waiting for the next request.
  const overlay = solana ? meteoraPositionSync.portfolio(solana, null, state.positions ?? []) : null;
  const positions = overlay && (state.positions || overlay.visible.length) ? overlay.visible : null;
  return { updating: !!overlay?.updating, delayed: delayed && !!overlay?.updating, positions, totalPools: state.totalPools, hasMore: state.hasMore, loading, error: state.error, retry };
}
