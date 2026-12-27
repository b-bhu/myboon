import { useLayoutEffect, useState, useRef, useCallback } from 'react';
import { phoenixWithdrawalMicros } from '@myboon/shared/wallet-summary';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { PHOENIX_API_PATH, fetchPhoenixMarket } from '../phoenix.api';
import { parseDiscovery } from '../discovery/model';
import { requestCatalog } from '../discovery/useDiscovery';
import { verifyListing } from '../detail';
import type { Snapshot } from '../trade/review';
import type { Account, Page, EventRow } from './contract';
import { validatePositions, type Markets } from './model';

class Expired extends Error {}
async function read<T>(owner: string, suffix: string, signal: AbortSignal): Promise<T> {
  const res = await fetchWithTimeout(
    resolveApiBaseUrl() + PHOENIX_API_PATH + '/v2/accounts/' + encodeURIComponent(owner) + suffix,
    { method: 'GET', signal, cache: 'no-store', headers: { 'Cache-Control': 'no-store' }, timeoutMs: 30000 },
  );
  const data = await res.json();
  if (res.status === 400 && data.code === 'INVALID_INPUT') throw new Expired();
  if (!res.ok) throw Error();
  return data;
}
export async function account(owner: string, signal: AbortSignal) {
  const data = await read<Account>(owner, '', signal);
  return validateAccount(owner, data);
}
function validateAccount(owner: string, raw: unknown) {
  const data = raw as Account;
  const children = data.accounts;
  if (
    data.authority !== owner ||
    data.version !== 1 ||
    data.traderPdaIndex !== 0 ||
    !Number.isSafeInteger(data.head) ||
    data.head <= 0 ||
    !['ready', 'restricted', 'activation_required', 'unregistered'].includes(data.status) ||
    (data.status === 'ready' && !Array.isArray(children)) ||
    (children &&
      (!Number.isSafeInteger(data.slot) ||
        !data.slot ||
        data.slot < 0 ||
        Math.abs(data.slot - data.head) > 32 ||
        !children.some((c) => c.subaccountIndex === 0) ||
        new Set(children.map((c) => c.subaccountIndex)).size !== children.length ||
        children.some((c) => !Array.isArray(c.positions) || !Array.isArray(c.orders))))
  )
    throw Error();
  // Older APIs converted the margin decimal straight to a float. Cap the
  // displayed limit by its original wire decimal before either Move entry.
  const cross = children?.find((c) => c.subaccountIndex === 0);
  if (cross) {
    const micros = phoenixWithdrawalMicros(cross.margin?.withdrawableQuoteCollateral?.ui);
    cross.withdrawableUsdc =
      micros === null || cross.withdrawableUsdc == null || !Number.isFinite(cross.withdrawableUsdc)
        ? null
        : Math.min(cross.withdrawableUsdc, Number(micros) / 1e6);
  }
  return data;
}
type Result<T> = { background?: boolean; value?: T; failed?: boolean; loading?: boolean; at?: number };
export function useRead(enabled: boolean, epoch: number, load: (signal: AbortSignal) => Promise<Account>) {
  const [result, set] = useState<Result<Account>>({});
  const latest = useRef<Account | undefined>(undefined);
  const older = useCallback((value: Account) => {
    const last = latest.current;
    if (!last?.slot || last.authority !== value.authority) return false;
    // An access restriction or loss of registration must block actions immediately.
    if (value.status !== 'ready') return false;
    if (!value.slot) return true;
    return (
      value.slot < last.slot || (value.slot === last.slot && (value.slotIndex ?? -1) < (last.slotIndex ?? -1))
    );
  }, []);
  const silent = useRef(false);
  const applyClose = useCallback(
    (owner: string, snapshot: Snapshot) => {
      if (snapshot.confirmation !== 'finalized' || snapshot.pending || snapshot.status !== 'ready') return;
      try {
        const value = validatePositions(validateAccount(owner, snapshot));
        if (!value.accounts?.every((child) => Array.isArray(child.triggers))) return;
        if (older(value)) return;
        latest.current = value;
        silent.current = true;
        set({ value, at: Date.now() });
      } catch {
        // Resume the normal account read if the confirmation lacks a valid profile.
      }
    },
    [older],
  );
  const [attempt, bump] = useState(0);
  useLayoutEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    const background = silent.current;
    silent.current = false;
    set((prev) => ({ ...prev, background, loading: true, failed: false }));
    void load(ctrl.signal).then(validatePositions).then(
      (value) => {
        if (ctrl.signal.aborted) return;
        if (older(value)) {
          set((prev) => ({
            ...prev,
            loading: false,
            failed: !value.slot || !prev.at || Date.now() - prev.at >= 20000,
          }));
          return;
        }
        latest.current = value;
        set({ value, at: Date.now() });
      },
      () => {
        if (!ctrl.signal.aborted) set((prev) => ({ ...prev, loading: false, failed: true }));
      },
    );
    return () => ctrl.abort();
  }, [load, enabled, epoch, attempt, older]);
  return {
    ...result,
    applyClose,
    retry: useCallback(() => bump((n) => n + 1), []),
    renew: useCallback(() => {
      silent.current = true;
      bump((n) => n + 1);
    }, []),
  };
}
export type Source = { symbol?: string; marketId?: string };
export function useMarkets(data: Account | undefined, source: Source, enabled: boolean, epoch: number) {
  const [markets, set] = useState<Markets>(new Map());
  const ids = useRef(new Map<string, string>());
  const symbols = JSON.stringify(
    [
      ...new Set(
        data?.accounts?.flatMap((c) =>
          [...c.positions, ...c.orders, ...(c.triggers ?? [])].map((x) => x.symbol),
        ),
      ),
    ].sort(),
  );
  const { symbol, marketId } = source;
  useLayoutEffect(() => {
    if (!enabled) return;
    if (symbols === '[]') {
      set(new Map());
      return;
    }
    const ctrl = new AbortController(),
      signal = ctrl.signal;
    let timer: ReturnType<typeof setTimeout>;
    function retainStale(missing: string[], next: Markets) {
      set((previous) => {
        const merged = new Map(next);
        for (const name of missing) {
          const last = previous.get(name);
          if (last && last.id === ids.current.get(name)) merged.set(name, { ...last, stale: true });
        }
        return merged;
      });
    }
    async function load() {
      try {
        const catalog = parseDiscovery(await requestCatalog(signal));
        // A future observation must never mature in memory while config loads.
        const received = Date.now();
        const next: Markets = new Map();
        const failed: string[] = [];
        await Promise.all(
          (JSON.parse(symbols) as string[]).map(async (name) => {
            const route = name + '-PERP',
              candidate = catalog.markets.find((m) => m.route === route);
            if (!candidate || signal.aborted) return;
            if (
              (symbol === route || marketId === candidate.id) &&
              (symbol !== route || marketId !== candidate.id)
            )
              return;
            try {
              const market = await fetchPhoenixMarket(route, signal);
              const listing = verifyListing(catalog, market, route, ids.current.get(name) ?? candidate.id);
              if (signal.aborted) return;
              ids.current.set(name, listing.id);
              next.set(name, { ...listing, receivedAt: received, precision: market.precision });
            } catch {
              failed.push(name);
            }
          }),
        );
        if (!signal.aborted) retainStale(failed, next);
      } catch {
        if (!signal.aborted) retainStale(JSON.parse(symbols), new Map());
      }
      if (!signal.aborted) timer = setTimeout(load, 12000);
    }
    void load();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [symbols, symbol, marketId, enabled, epoch]);
  return markets;
}
// Deposits and withdrawals alone say nothing about prior trading. Read past
// cash-only pages until an execution is found or the portfolio cursor ends.
const cashOnly = (rows: EventRow[]) => rows.every((r) => r.type === 'deposit' || r.type === 'withdrawal');
type History = {
  rows: EventRow[];
  reasons: string[];
  loading: boolean;
  failure?: 'loop' | 'retry';
  done?: boolean;
};
const initial = (): History => ({ rows: [], reasons: [], loading: true });
export function useHistory(
  owner: string,
  enabled: boolean,
  epoch: number,
  selected = true,
  checkTrades = false,
) {
  const [state, set] = useState(initial);
  // Only retain depth for a suspend/resume of this session. Tab changes
  // and manual restarts deliberately begin a new history traversal.
  const retained = useRef<EventRow[]>([]);
  const next = useRef<() => void>(() => {});
  const [reset, restart] = useState(0);
  useLayoutEffect(() => {
    next.current = () => {};
    if (!selected) retained.current = [];

    if (!enabled) return;
    const ctrl = new AbortController(),
      signal = ctrl.signal;
    const visited = new Set<string>(),
      seen = new Set<string>();
    let cursor: string | null = null,
      restarted = false,
      busy = false,
      done = false;
    let current = initial();
    const prior = retained.current;
    let restoring = prior.length > 0;
    function update(changes: Partial<History>) {
      current = { ...current, ...changes };
      if (restoring && current.loading) {
        set({ ...initial(), rows: prior });
      } else {
        restoring = false;
        retained.current = current.rows;
        set(current);
      }
    }
    async function load() {
      if (busy || done || signal.aborted) return;
      busy = true;
      update({ loading: true, failure: undefined });
      try {
        while (!signal.aborted) {
          let page: Page;
          try {
            page = await read<Page>(
              owner,
              '/history?limit=30' + (cursor === null ? '' : '&cursor=' + encodeURIComponent(cursor)),
              signal,
            );
          } catch (e) {
            if (signal.aborted) return;
            if (e instanceof Expired && cursor !== null && !restarted) {
              cursor = null;
              visited.clear();
              seen.clear();
              restarted = true;
              current = initial();
              update({});
              continue;
            }
            throw e;
          }
          if (signal.aborted) return;
          if (
            page.scope !== 'portfolio_0' ||
            !Array.isArray(page.rows) ||
            !page.coverage?.flight ||
            !['complete', 'empty', 'partial'].includes(page.coverage.status) ||
            (page.nextCursor !== null && typeof page.nextCursor !== 'string')
          )
            throw Error();
          const added = page.rows.filter((row) => {
            const id = row.type === 'flight_fee' ? 'group:' + row.groupId : 'event:' + row.id;
            if (seen.has(id)) return false;
            seen.add(id);
            return true;
          });
          cursor = page.nextCursor;
          const loop = cursor !== null && visited.has(cursor);
          done = cursor === null || loop;
          if (cursor !== null) visited.add(cursor);
          const { reasons, flight, status } = page.coverage;
          const rows = current.rows.concat(added);
          // Rebuild from page one using new cursors. Include the old tail
          // when new records shifted it just beyond a page boundary.
          const tail = prior[prior.length - 1];
          const more =
            !done &&
            ((checkTrades && cashOnly(rows)) ||
              !added.length ||
              (restoring &&
                (rows.length < prior.length ||
                  (tail &&
                    !rows.some((r) => r.id === tail.id) &&
                    rows[rows.length - 1].timestamp >= tail.timestamp))));
          update({
            rows,
            reasons: [
              ...new Set([
                ...current.reasons,
                ...reasons.filter((reason) => reason !== 'page_limit' || cursor === null),
                ...flight.reasons.map((r) => 'Flight ' + r),
                ...(status === 'partial' && !reasons.length && !flight.reasons.length
                  ? ['limited coverage']
                  : []),
              ]),
            ],
            loading: more,
            done: cursor === null,
            failure: loop ? 'loop' : undefined,
          });
          if (!more) return;
        }
      } catch {
        if (!signal.aborted) update({ loading: false, failure: 'retry' });
      } finally {
        busy = false;
      }
    }
    next.current = () => {
      if (current.failure === 'loop') restart((n) => n + 1);
      else void load();
    };
    void load();
    return () => ctrl.abort();
  }, [enabled, epoch, owner, reset, selected, checkTrades]);
  const noTrades =
    state.done === true &&
    !state.failure &&
    !state.loading &&
    cashOnly(state.rows) &&
    state.reasons.every((reason) => reason === 'unpriced_cash_flow' || reason === 'missing_asset_scale');
  return { ...state, noTrades, next: useCallback(() => next.current(), []) };
}
