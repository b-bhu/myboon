import { fillPositionDetails } from '@/features/meteora/meteora.all-positions';
import { useCallback, useSyncExternalStore } from 'react';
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

type Snapshot = MeteoraPositionsState & { loading: boolean; delayed: boolean };
const EMPTY: Snapshot = { positions: null, totalPools: 0, hasMore: false, error: null, loading: false, delayed: false };
const INITIAL = { ...EMPTY, loading: true };
const feeds = new Map<string, ReturnType<typeof createFeed>>();

// Discovery, pool details and the positions list share the wallet summary. Only
// a detail subscriber asks for missing pool data. Never use this cache to sign.
function createFeed(wallet: string) {
  const readers = new Map<() => void, boolean>();
  let snapshot = INITIAL;
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe: (() => void) | undefined;
  let summary: MeteoraPositionsResponse | undefined;
  let receivedAt = 0;
  let detailed = false;
  let attempt = 0;

  function publish(next: Snapshot) {
    snapshot = next;
    for (const notify of readers.keys()) notify();
  }

  function schedule() {
    const delay = positionRefreshDelays[attempt];
    if (delay === undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      attempt++;
      void load();
    }, delay);
  }

  async function load(cached?: MeteoraPositionsResponse) {
    clearTimeout(timer);
    timer = undefined;
    const controller = new AbortController();
    request = controller;
    const { signal } = controller;
    try {
      let payload = cached;
      if (!payload) {
        const url = meteoraPositionsUrl(resolveApiBaseUrl(), wallet)!;
        const response = await fetchWithTimeout(url, {
          headers: { Accept: 'application/json', ...apiClientSessionHeaders() }, signal,
        });
        if (signal.aborted) return;
        if (response.status === 502 && attempt === 0) {
          // This is still the first load. Never show an empty wallet while waiting.
          schedule();
          return;
        }
        payload = await response.json().catch(() => null);
        if (signal.aborted) return;
        if (!response.ok || payload?.status !== 'ok') {
          summary = undefined;
          const failure = !response.ok && payload?.status === 'ok' ? null : payload ?? null;
          publish({ ...applyMeteoraPositionsResponse(snapshot, failure), loading: false, delayed: false });
          if (meteoraPositionSync.hasRecentChange(wallet)) schedule();
          return;
        }
        if (!Array.isArray(payload.positions)) throw new Error('Invalid wallet summary');
        summary = payload;
        receivedAt = Date.now();
        detailed = false;
      }
      let rows = payload.positions;
      if (Array.from(readers.values()).includes(true)) {
        // Don't hold up unrelated positions behind a supplemental pool read.
        publish({ ...applyMeteoraPositionsResponse(snapshot, payload), loading: false, delayed: false });
        rows = await fillPositionDetails(rows, wallet, signal,
          row => meteoraPositionSync.needsUpdate(wallet, row), meteoraPositionSync.missingRows(wallet, rows));
        if (signal.aborted) return;
        if (cached && rows !== cached.positions) {
          // fillPositionDetails replaces or appends only rows it read from a pool.
          // Keep those observations across navigation. They prove neither wallet
          // indexing nor that untouched rows in this cached summary are fresh.
          const direct = rows.filter((row, index) => row !== cached.positions[index]);
          if (direct.length) meteoraPositionSync.portfolio(wallet, null, direct, true, []);
        }
        detailed = true;
      }
      const { visible, pending, updating } = meteoraPositionSync.portfolio(wallet, null, rows, !cached, payload.positions);
      publish({ ...applyMeteoraPositionsResponse(snapshot, { ...payload, positions: visible }),
        loading: false, delayed: updating && attempt >= positionRefreshDelays.length });
      if (pending) schedule();
    } catch {
      if (signal.aborted) return;
      publish({ ...applyMeteoraPositionsResponse(snapshot, null), loading: false, delayed: false });
      if (meteoraPositionSync.hasRecentChange(wallet)) schedule();
    } finally {
      if (request === controller) request = undefined;
    }
  }

  function refresh() {
    // A wallet mutation invalidates even a read that started just before it.
    request?.abort();
    attempt = 0;
    publish({ ...snapshot, loading: true, delayed: false });
    void load();
  }

  function subscribe(notify: () => void, details: boolean) {
    readers.set(notify, details);
    if (readers.size === 1) {
      unsubscribe = subscribeWalletDataChanged(refresh);
      refresh();
    } else if (!request && !timer && (snapshot.error || Date.now() - receivedAt > 30_000)) {
      refresh();
    } else if (details && !detailed && !request && summary && !snapshot.error && !snapshot.loading) {
      void load(summary);
    }
    return () => {
      readers.delete(notify);
      if (readers.size) return;
      unsubscribe?.();
      request?.abort();
      clearTimeout(timer);
      feeds.delete(wallet);
    };
  }
  return { subscribe, snapshot: () => snapshot, retry: () => { if (!request) refresh(); } };
}

export function useMeteoraPositions(solana: string | null, includeDetails = false): UseMeteoraPositionsResult {
  const subscribe = useCallback((notify: () => void) => {
    if (!solana) return () => {};
    const feed = feeds.get(solana) ?? createFeed(solana);
    feeds.set(solana, feed);
    return feed.subscribe(notify, includeDetails);
  }, [solana, includeDetails]);
  const read = useCallback(() => solana ? feeds.get(solana)?.snapshot() ?? INITIAL : EMPTY, [solana]);
  const state = useSyncExternalStore(subscribe, read, read);
  const retry = useCallback(() => { if (solana) feeds.get(solana)?.retry(); }, [solana]);
  // Mask pre-confirmation balances before the next wallet read lands.
  const overlay = solana ? meteoraPositionSync.portfolio(solana, null, state.positions ?? []) : null;
  const positions = overlay && (state.positions || overlay.visible.length) ? overlay.visible : null;
  return { ...state, updating: !!overlay?.updating, delayed: state.delayed && !!overlay?.updating, positions, retry };
}
