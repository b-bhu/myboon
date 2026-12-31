/**
 * wallet-summary.store — the one shared record behind useWalletSummary (#1137).
 *
 * Every Wallet surface used to run its own `GET /wallet/summary` per
 * `useWalletSummary` call, so the Spot token list header and the Portfolio
 * could disagree (two fetches minutes apart) and duplicates spent the api's
 * shared rate limit (#1137). This module keeps one record per address pair
 * (`solana|evm`) at module level:
 *
 * - At most one request per pair is in flight; a screen mounting while one
 *   runs shares it.
 * - A screen mounting while the held answer (settled success or failure) is
 *   younger than the server's own 15 second cache (#764) uses it without a
 *   request; older, it fetches.
 * - `retry` (pull-to-refresh, a per-app Retry, Send's post-send refetch)
 *   bypasses the freshness window and refetches for every screen of the pair.
 * - A failed refetch keeps the held summary — the trust rule (#767): never
 *   blanked, only `error` and `errorStatus` change (#780).
 * - When `notifyWalletDataChanged()` fires (a confirmed send, swap or move),
 *   every loaded pair refetches once at once and once more 16 seconds later
 *   (after the server cache), then stops.
 *
 * Pure React-free store: the fetch, clock, timers and the wallet-changed bus
 * are injectable (./wallet-summary.store.test.ts). `useWalletSummary`
 * subscribes to the module-level `walletSummaryStore`.
 */

import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { apiClientSessionHeaders } from '@/lib/api-client-session';
import type { WalletSummary } from '@myboon/shared/wallet-summary';
import { subscribeWalletDataChanged } from './wallet.refresh';

/**
 * The server caches the whole summary for 15 seconds (#764): a held answer
 * younger than this is reused without a request (#1137).
 */
export const WALLET_SUMMARY_FRESH_MS = 15_000;

/**
 * After wallet data changed, one refetch runs at once and one more after the
 * server cache has moved on, then the pair stops (#1137).
 */
export const WALLET_SUMMARY_REFRESH_AGAIN_MS = 16_000;

export type Outcome = 'success' | 'failure' | 'timeout' | 'cancelled';

// A waiter belongs to one loading snapshot, even if another fetch starts
// synchronously from a subscriber when this one publishes its result.
const completions = new WeakMap<WalletSummaryRecord, Promise<Outcome>>();

export function summaryCompletion(record: WalletSummaryRecord): Promise<Outcome> {
  return completions.get(record) ?? Promise.resolve(record.error ? 'failure' : record.summary ? 'success' : 'cancelled');
}

/** The fields every surface of one address pair reads. */
export interface WalletSummaryRecord {
  readonly summary: WalletSummary | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly errorStatus: number | null;
}

/** Pair key (`solana|evm`) — the store's one record lives per pair. */
export function walletSummaryPairKey(solana: string | null, evm: string | null): string {
  return `${solana ?? ''}|${evm ?? ''}`;
}

const EMPTY_PAIR_KEY = walletSummaryPairKey(null, null);

/** A pair nobody has requested yet: present addresses are loading. */
const INITIAL_RECORD: WalletSummaryRecord = Object.freeze({
  summary: null,
  loading: true,
  error: null,
  errorStatus: null,
});

/** No addresses: nothing to fetch, so the record settles empty (#725). */
const EMPTY_RECORD: WalletSummaryRecord = Object.freeze({
  summary: null,
  loading: false,
  error: null,
  errorStatus: null,
});

/** A failed HTTP answer: the only failure that carries the server's status. */
class WalletSummaryHttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'WalletSummaryHttpError';
    this.status = status;
  }
}

function readErrorMessage(payload: unknown, status: number): string {
  const record = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  if (record) {
    const direct = record.error;
    if (typeof direct === 'string' && direct) return direct;
    if (direct && typeof direct === 'object') {
      const message = (direct as Record<string, unknown>).message;
      if (typeof message === 'string' && message) return message;
    }
  }
  return `Wallet summary failed (HTTP ${status})`;
}

interface SummaryEntry extends WalletSummaryRecord {
  readonly solana: string | null;
  readonly evm: string | null;
  /** Clock read when the last attempt settled; freshness counts from here. */
  readonly settledAt: number | null;
  /** The one request per pair allowed at a time. */
  readonly inFlight: boolean;
}

export interface WalletSummaryStoreDeps {
  /** The server call; the default fetch wrapper is `fetchWithTimeout` (lib/api). */
  fetch?: typeof fetchWithTimeout;
  /** Freshness clock; the default is `Date.now`. */
  now?: () => number;
  /** The wallet-changed second refetch's timer; defaults wrap setTimeout. */
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** The wallet-changed bus; the default is ./wallet.refresh. */
  subscribeWalletDataChanged?: (listener: () => void) => () => void;
}

export interface WalletSummaryStore {
  /** The pair's current record; the same object between store updates. */
  get(pairKey: string): WalletSummaryRecord;
  /** `listener` runs on every record update of the pair; returns unsubscribe. */
  subscribe(pairKey: string, listener: () => void): () => void;
  /**
   * Mount and identity-change read: shares an in-flight request, reuses a
   * fresh answer, otherwise starts the pair's one request. No addresses: no
   * request, no error.
   */
  request(pairKey: string, solana: string | null, evm: string | null): void;
  /** Forced refetch: bypasses freshness, still one request per pair. */
  retry(pairKey: string, solana: string | null, evm: string | null): void;
  /** Tests only: clear timers, drop the records and leave the wallet-changed bus. */
  dispose(): void;
}

export function createWalletSummaryStore(deps: WalletSummaryStoreDeps = {}): WalletSummaryStore {
  const doFetch = deps.fetch ?? fetchWithTimeout;
  const now = deps.now ?? Date.now;
  const setTimer =
    deps.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
  const clearTimer =
    deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const onWalletChanged =
    deps.subscribeWalletDataChanged ?? subscribeWalletDataChanged;

  const activeReads = new Map<string, AbortController>();
  const finishReads = new Map<string, (outcome: Outcome) => void>();
  const records = new Map<string, SummaryEntry>();
  const listeners = new Map<string, Set<() => void>>();
  /** The one pending wallet-changed second refetch per pair. */
  const againTimers = new Map<string, unknown>();
  let leftWalletBus: (() => void) | null = null;

  function notify(pairKey: string): void {
    const set = listeners.get(pairKey);
    if (!set) return;
    for (const listener of Array.from(set)) {
      try {
        listener();
      } catch {
        /* A broken screen never changes trade truth. */
      }
    }
  }

  /** Replace the pair's record (new object — subscribers never read a mutation). */
  function setEntry(entry: SummaryEntry, outcome?: Outcome): void {
    const pairKey = walletSummaryPairKey(entry.solana, entry.evm);
    const controller = activeReads.get(pairKey);
    if (entry.inFlight && controller) {
      completions.set(entry, new Promise<Outcome>((resolve) => {
        const cancel = () => finish('cancelled');
        const finish = (result: Outcome) => {
          controller.signal.removeEventListener('abort', cancel);
          if (finishReads.get(pairKey) === finish) finishReads.delete(pairKey);
          resolve(result);
        };
        finishReads.set(pairKey, finish);
        controller.signal.addEventListener('abort', cancel, { once: true });
      }));
    }
    records.set(pairKey, entry);
    if (!entry.inFlight) finishReads.get(pairKey)?.(outcome ?? (entry.error ? 'failure' : 'success'));
    notify(pairKey);
  }

  function blank(pairKey: string, solana: string | null, evm: string | null): SummaryEntry {
    return {
      summary: null,
      loading: false,
      error: null,
      errorStatus: null,
      solana,
      evm,
      settledAt: null,
      inFlight: false,
    };
  }

  function current(pairKey: string, fallback: SummaryEntry | undefined): SummaryEntry {
    return records.get(pairKey) ?? fallback ?? blank(pairKey, null, null);
  }

  function startFetch(pairKey: string, solana: string | null, evm: string | null): void {
    if (!solana && !evm) return;
    const existing = records.get(pairKey);
    // One request per pair, always: a refetch while one runs shares it (the
    // answer may predate a wallet change; the 16 s refetch below catches up).
    if (existing?.inFlight) return;
    const controller = new AbortController();
    activeReads.set(pairKey, controller);
    setEntry({ ...(existing ?? blank(pairKey, solana, evm)), loading: true, inFlight: true });

    const params = new URLSearchParams();
    if (solana) params.set('solana', solana);
    if (evm) params.set('evm', evm);

    void doFetch(`${resolveApiBaseUrl()}/wallet/summary?${params.toString()}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json', ...apiClientSessionHeaders() },
    })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as unknown;
        if (!response.ok || !payload || typeof payload !== 'object') {
          const message = response.ok
            ? 'Wallet summary returned no data.'
            : readErrorMessage(payload, response.status);
          // The server answered, so its status travels with the failure
          // (#780): only 404 may enable the sample-data fallback.
          throw new WalletSummaryHttpError(message, response.status);
        }
        const summary = payload as WalletSummary;
        // The cache key isolates requests. Also verify the response before
        // publishing it, so a misrouted payload cannot replace held values.
        if ((summary.solana ?? null) !== solana ||
            (summary.evm?.toLowerCase() ?? null) !== (evm?.toLowerCase() ?? null)) {
          throw new Error('Wallet summary belongs to another account.');
        }
        return summary;
      })
      .then((summary) => {
        if (controller.signal.aborted) return;
        activeReads.delete(pairKey);
        setEntry({
          ...current(pairKey, existing),
          summary,
          loading: false,
          error: null,
          errorStatus: null,
          settledAt: now(),
          inFlight: false,
        });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        activeReads.delete(pairKey);
        const name = (err as { name?: string } | null)?.name;
        if (name === 'TimeoutError' || name === 'AbortError') {
          finishReads.get(pairKey)?.(name === 'TimeoutError' ? 'timeout' : 'cancelled');
        }
        // The previously held summary is deliberately NOT cleared: a failed
        // refresh never blanks a value the screens are showing (#767).
        setEntry({
          ...current(pairKey, existing),
          loading: false,
          error: err instanceof Error && err.message ? err.message : 'Wallet summary request failed.',
          errorStatus: err instanceof WalletSummaryHttpError ? err.status : null,
          settledAt: now(),
          inFlight: false,
        });
      });
  }

  function handleWalletChanged(): void {
    for (const entry of Array.from(records.values())) {
      if (!entry.solana && !entry.evm) continue;
      const pairKey = walletSummaryPairKey(entry.solana, entry.evm);
      // Once at now (an in-flight request is shared, per the one-request rule).
      startFetch(pairKey, entry.solana, entry.evm);
      // Once more 16 seconds later, then stop: nothing schedules further.
      const pending = againTimers.get(pairKey);
      if (pending !== undefined) clearTimer(pending);
      againTimers.set(
        pairKey,
        setTimer(() => {
          againTimers.delete(pairKey);
          const entry2 = records.get(pairKey);
          if (!entry2 || (!entry2.solana && !entry2.evm)) return;
          startFetch(pairKey, entry2.solana, entry2.evm);
        }, WALLET_SUMMARY_REFRESH_AGAIN_MS),
      );
    }
  }

  leftWalletBus = onWalletChanged(handleWalletChanged);

  return {
    get(pairKey) {
      return records.get(pairKey) ?? (pairKey === EMPTY_PAIR_KEY ? EMPTY_RECORD : INITIAL_RECORD);
    },
    subscribe(pairKey, listener) {
      let set = listeners.get(pairKey);
      if (!set) {
        set = new Set();
        listeners.set(pairKey, set);
      }
      set.add(listener);
      return () => {
        const own = listeners.get(pairKey);
        if (!own) return;
        own.delete(listener);
        if (own.size === 0) {
          listeners.delete(pairKey);
          // Preserve deduplication across a same-tick resubscription, but discard
          // a retired identity before future wallet refreshes can refetch it.
          queueMicrotask(() => {
            if (listeners.has(pairKey)) return;
            activeReads.get(pairKey)?.abort();
            activeReads.delete(pairKey);
            const pending = againTimers.get(pairKey);
            if (pending !== undefined) clearTimer(pending);
            againTimers.delete(pairKey);
            records.delete(pairKey);
          });
        }
      };
    },
    request(pairKey, solana, evm) {
      if (!solana && !evm) return;
      const entry = records.get(pairKey);
      // In flight: share it. Fresh (younger than the server cache): reuse the
      // held answer, no request. Otherwise: start the pair's request.
      if (entry?.inFlight) return;
      if (entry && entry.settledAt !== null && now() - entry.settledAt < WALLET_SUMMARY_FRESH_MS) {
        return;
      }
      startFetch(pairKey, solana, evm);
    },
    retry(pairKey, solana, evm) {
      // Forced: freshness never stands between a refetch and the server.
      startFetch(pairKey, solana, evm);
    },
    dispose() {
      for (const handle of againTimers.values()) clearTimer(handle);
      againTimers.clear();
      for (const controller of activeReads.values()) controller.abort();
      activeReads.clear();
      records.clear();
      listeners.clear();
      leftWalletBus?.();
      leftWalletBus = null;
    },
  };
}

/**
 * The module-level store `useWalletSummary` serves every Wallet surface from,
 * so one address pair has one record — and one in-flight request (#1137).
 */
export const walletSummaryStore = createWalletSummaryStore();
