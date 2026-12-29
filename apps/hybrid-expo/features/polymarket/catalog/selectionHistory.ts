import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { AppState } from 'react-native';
import type { MarketPoint } from '@/features/charts';
import type { PricePoint } from '../polymarket.types';
import { fetchOddsHistory, fetchPriceHistory } from './reads';
import { withLivePoint } from './selection';
import { appendObservation, historicalEnd, oddsSamples, oddsWindow, type HistoryTiming, type OddsRange, type RoundBounds } from './oddsAdapter';
import type { MarketState } from './stream';

type History = { key: string; lines: PricePoint[][]; failed: boolean };

// A wallet prompt or a fresh quote can finish after the user moved on.
export function useActiveSelection(assetId: string | null) {
  const active = useRef<string | null>(null);
  useFocusEffect(useCallback(() => {
    active.current = assetId;
    return () => { active.current = null; };
  }, [assetId]));
  return active;
}

export function useSelectionHistory(
  ids: readonly string[], interval: '5m' | '1h' | '1d', prices: Record<string, number | null>,
  attempt = 0,
) {
  const tokens = ids.join(',');
  const key = interval + ':' + tokens + ':' + attempt;
  const [data, setData] = useState<History | null>(null);
  useFocusEffect(useCallback(() => {
    if (!tokens) return;
    let current = true;
    let failed = false;
    void Promise.all(tokens.split(',').map(async id => {
      try {
        return (await fetchPriceHistory(id, interval)).history;
      } catch {
        failed = true;
        return [];
      }
    })).then(lines => {
      if (current) setData({ key, lines, failed });
    });
    return () => { current = false; };
  }, [key, tokens, interval]));

  // The previous market's response cannot be paired with the new labels,
  // including the frame before React cleans up the previous effect.
  const lines = useMemo(() => {
    if (data?.key !== key) return [];
    const assets = tokens.split(',');
    const now = Math.floor(Date.now() / 1000);
    return data.lines.map((line, i) => withLivePoint(line, prices[assets[i]], now));
  }, [data, key, tokens, prices]);
  return { lines, loading: Boolean(tokens) && data?.key !== key, failed: data?.key === key && data.failed };
}

type Observations = { key: string; lines: MarketPoint[][] };
type Snapshot = Observations & { revision: string; loading: boolean; failed: boolean; paused: boolean };
export type OddsAsset = {
  assetId: string; version: string | null | undefined; conditionId: string;
  label: string; color: string; live: boolean; timing?: HistoryTiming;
};
export type OddsStream = MarketState & { priceTimes?: Record<string, number> };

/** Preview details own the market subscription. Reuse it across Chart and Book,
 * and refresh history on SDK reconnect snapshots as well as manual retries. */
export function useOddsHistory(
  assets: OddsAsset[], stream: OddsStream, range: OddsRange, attempt: number, round?: RoundBounds,
) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [tail, setTail] = useState<Observations>();
  const ids = assets.map(a => a.assetId).join(',');
  const start = round?.start;
  const end = round?.end;
  const ends = assets.map(a => historicalEnd(a.timing));
  const settledAt = ends.length && ends.every((end): end is number => end != null) ? Math.max(...ends) : undefined;
  const key = JSON.stringify([range, start, end, settledAt, assets.map(a => [a.version, a.conditionId, a.assetId])]);
  const bounds = useCallback(() => oddsWindow(range, Date.now(),
    start != null && end != null ? { start, end } : undefined, settledAt), [range, start, end, settledAt]);
  const live = assets.some(a => a.live && !stream.closed.includes(a.assetId));
  const connected = live && stream.status === 'live';
  const revision = JSON.stringify([attempt, connected, stream.closed, stream.snapshots]);

  useFocusEffect(useCallback(() => {
    if (!ids) return;
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function sync(state: string) {
      clearTimeout(timer);
      request?.abort();
      const paused = state !== 'active';
      setSnapshot(previous => ({
        key, revision, lines: previous?.key === key ? previous.lines : [],
        failed: false, loading: !paused, paused,
      }));
      if (paused) return;
      request = new AbortController();
      const { signal } = request;
      const window = bounds();
      void Promise.all(ids.split(',').map(id =>
        fetchOddsHistory(id, window, signal).catch(() => null),
      )).then(lines => {
        if (signal.aborted) return;
        setSnapshot(previous => ({
          key, revision, loading: false, paused: false, failed: lines.some(line => !line),
          lines: lines.map((line, i) => line ?? (previous?.key === key ? previous.lines[i] : undefined) ?? []),
        }));
        if (live) timer = setTimeout(() => sync('active'), window.bucketMs);
      });
    }
    const subscription = AppState.addEventListener('change', sync);
    sync(AppState.currentState);
    return () => {
      subscription.remove();
      clearTimeout(timer);
      request?.abort();
    };
  }, [key, ids, bounds, live, revision]));

  const current = snapshot?.key === key ? snapshot : undefined;
  const paused = current?.paused;
  useEffect(() => {
    if (!connected || paused) return;
    const window = bounds();
    setTail(previous => {
      const existing = previous?.key === key ? previous.lines : [];
      let changed = false;
      const lines = assets.map(({ assetId, live: watching, conditionId }, i) => {
        const timeMs = stream.priceTimes?.[assetId];
        const value = stream.prices[assetId];
        const last = current?.lines[i]?.at(-1);
        const prior = existing[i] ?? [];
        const book = stream.books[assetId];
        if (book && (book.assetId !== assetId || book.conditionId?.toLowerCase() !== conditionId.toLowerCase())) return prior;
        if (!watching || stream.closed.includes(assetId) || timeMs == null || value == null ||
          (last && timeMs <= last.timeMs)) return prior;
        const next = appendObservation(prior, { timeMs, value }, window);
        if (next !== prior) changed = true;
        return next;
      });
      return changed ? { key, lines } : previous;
    });
  }, [connected, paused, bounds, key, stream, assets, current]);

  const window = bounds();
  const lines = assets.map((_, i) => {
    const history = current?.lines[i] ?? [];
    const ticks = tail?.key === key ? tail.lines[i] ?? [] : [];
    return oddsSamples([...ticks, ...history], window);
  });
  return { key, lines, window, hasSnapshot: !!current?.lines.length,
    loading: current?.revision !== revision || current.loading, failed: current?.failed,
    stale: paused || (live && !connected) };
}
