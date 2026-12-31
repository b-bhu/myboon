import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { HEATMAP_FRESH_MS, heatmapDeadline } from './activity-data';
import { fetchTokenHeatmap } from './token-heatmap.api';
import * as feedTrace from './feed-trace';
import type { HeatmapInterval, TokenHeatmapResult } from './token-heatmap.types';

type State = { interval: HeatmapInterval; data: TokenHeatmapResult | null; loading: boolean; error: string | null };

type Focus = { foreground: boolean; revision: number };
type Entry = { state: State; deadline: number | null };

export function useTokenHeatmap(interval: HeatmapInterval, active = true, fetcher = fetchTokenHeatmap, focus?: Focus) {
  const { foreground = true, revision = 0 } = focus ?? {};
  const enabled = active && foreground;
  // Only owners supplying screen and app focus can safely schedule foreground checks.
  const scheduled = focus !== undefined;
  const cache = useRef(new Map<HeatmapInterval, Entry>());
  const [states, setStates] = useState(() => new Map<HeatmapInterval, State>());
  const check = useRef<((manual: boolean) => Promise<void>) | null>(null);
  const load = useCallback(async () => { await check.current?.(true); }, []);

  useLayoutEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let request: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function publish(state: State) {
      setStates(previous => new Map(previous).set(interval, state));
    }

    function schedule(deadline: number | null) {
      if (!scheduled || disposed) return;
      clearTimeout(timer);
      const delay = deadline === null ? HEATMAP_FRESH_MS : deadline - Date.now();
      timer = setTimeout(() => { void read(false); }, Math.max(0, delay));
    }

    async function read(manual: boolean) {
      if (disposed || request) return;
      const entry = cache.current.get(interval);
      const previous = entry?.state ?? { interval, data: null, loading: false, error: null };
      const now = Date.now();
      if (scheduled && !manual && entry && entry.deadline !== null && entry.deadline > now
        && heatmapDeadline(previous.data, interval, previous.error, now) === entry.deadline) {
        feedTrace?.feedTraceDecision?.('heatmap', 'cache');
        publish(previous);
        schedule(entry.deadline);
        return;
      }

      clearTimeout(timer);
      const controller = new AbortController();
      request = controller;
      // A failed sample stays masked throughout retries, including interval round trips.
      publish({ ...previous, loading: true });
      let state: State;
      try {
        const data = await fetcher(interval, controller.signal);
        if (controller.signal.aborted || disposed) return;
        state = { interval, data, loading: false, error: null };
      } catch (cause) {
        if (controller.signal.aborted || disposed) return;
        state = { ...previous, loading: false,
          error: (cause instanceof Error && cause.message) || 'Token heatmap could not be loaded. Try again.' };
      }
      request = null;
      // An unusable answer cannot become reusable just because the clock advances.
      const deadline = heatmapDeadline(state.data, interval, state.error, Date.now());
      cache.current.set(interval, { state, deadline });
      publish(state);
      schedule(deadline);
    }

    check.current = read;
    return () => {
      disposed = true;
      check.current = null;
      clearTimeout(timer);
      request?.abort();
      if (request) {
        publish(cache.current.get(interval)?.state ?? { interval, data: null, loading: false, error: null });
      }
    };
  }, [enabled, fetcher, interval, scheduled]);

  // A focus notification can coincide with a deadline without replacing its request.
  useLayoutEffect(() => {
    if (enabled) void check.current?.(false);
  }, [enabled, fetcher, interval, revision, scheduled]);

  const current = states.get(interval) ?? { interval, data: null, loading: enabled, error: null };
  return { ...current, loading: enabled && current.loading, load };
}
