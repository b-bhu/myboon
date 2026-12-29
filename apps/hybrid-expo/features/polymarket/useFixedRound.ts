import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { RoundWindow } from './catalog/rounds';

/** An end boundary is irreversible, including after a system clock correction. */
export function useRoundClock(row: RoundWindow) {
  const [clock, set] = useState({ now: Date.now(), active: false, session: 0 });
  useFocusEffect(useCallback(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = (resume: boolean) => {
      const now = Date.now();
      set(old => ({ now: Math.max(old.now, now), active: true, session: old.session + (resume ? 1 : 0) }));
      const boundary = now < row.start ? row.start : row.end;
      // Keep checking while a successor may be visible on a past round.
      timer = setTimeout(() => tick(false), now < boundary ? Math.min(1000, boundary - now) : 1000);
    };
    const change = (state: string) => {
      clearTimeout(timer);
      if (state === 'active') tick(true);
      else set(old => ({ ...old, active: false }));
    };
    const sub = AppState.addEventListener('change', change);
    change(AppState.currentState);
    return () => { sub.remove(); change('inactive'); };
  }, [row.start, row.end]));
  return { ...clock, now: Math.max(clock.now, Date.now()) };
}

type Snapshot<T> = {
  value?: T;
  checked?: number;
  failed?: boolean;
  key?: string;
};

/** Refresh one source at a time. Cached observations may be shown during a
 * recheck, but callers must never treat them as current across a scope change. */
export function useRoundRead<T>(
  scope: string | null, read: (signal: AbortSignal, at: number) => Promise<T>,
  delay?: number, initial?: T,
) {
  const [state, set] = useState<Snapshot<T>>({ value: initial });
  const [attempt, retry] = useState(0);
  const source = useRef(read);
  useEffect(() => { source.current = read; }, [read]);
  const key = scope == null ? null : scope + ':' + attempt;
  useEffect(() => {
    if (key == null) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const checked = Date.now();
        const value = await source.current(signal, checked);
        if (!signal.aborted) set({ value, checked, key: key! });
      } catch {
        if (!signal.aborted) set(last => ({ ...last, key: key!, failed: true }));
      }
      if (!signal.aborted && delay) timer = setTimeout(load, delay);
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [key, delay]);
  const current = key != null && state.key === key;
  return {
    value: state.value, checked: current && !state.failed ? state.checked ?? null : null,
    loading: !current, failed: current && state.failed, retry: () => retry(n => n + 1),
  };
}
