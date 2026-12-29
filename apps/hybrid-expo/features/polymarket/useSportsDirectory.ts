import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { listCatalogEvents, type Match } from './catalog/catalog';
import {
  competitionFor, mergeEvents, readCompetitions, sections, sportsPage,
  type Competition, type Section, type SportsPage,
} from './catalog/sportsDirectory';

type Slice = Partial<SportsPage> & { depth?: number; pending?: boolean; failure?: 'page' | 'refresh' };
type Pages = Partial<Record<Section, Slice>>;

export function useSportsDirectory(league?: string | null, sport?: string) {
  const [directory, setDirectory] = useState<Competition[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let active = true;
    setFailed(false);
    void readCompetitions().then(next => {
      if (active) setDirectory(next);
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt]);

  const competition = useMemo(() => competitionFor(directory ?? [], league), [directory, league]);
  const scope = useMemo(() => ({ competition, sport: league ? undefined : sport }), [competition, league, sport]);
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; pages: Pages }>({ scope, pages: {} });
  const pages = useMemo(() => snapshot.scope === scope ? snapshot.pages : {}, [snapshot, scope]);
  const loaded = useRef(snapshot);
  useEffect(() => { loaded.current = snapshot; }, [snapshot]);
  const requests = useRef(new Map<Section, AbortController>());
  const anchor = useRef(new Date());

  const load = useCallback(async (section: Section, previous?: Slice) => {
    if (league && !scope.competition) return;
    const controller = new AbortController();
    requests.current.get(section)?.abort();
    requests.current.set(section, controller);
    const { signal } = controller;
    const patch = (next: Slice) => {
      if (signal.aborted) return;
      setSnapshot(current => {
        const prior = current.scope === scope ? current.pages : {};
        return { scope, pages: { ...prior, [section]: { ...prior[section], ...next } } };
      });
    };
    const last = loaded.current.scope === scope ? loaded.current.pages[section] : undefined;
    const cursor = previous?.cursor;
    const prior = last?.events ?? [];
    patch({ pending: true });
    try {
      // Use the original request parameters for every page in the same walk.
      const since = anchor.current;
      let result = await sportsPage(section, scope, since, signal, cursor);
      let depth = cursor ? (last?.depth ?? 1) + 1 : 1;
      let events = mergeEvents(cursor ? prior : [], result.events);
      while (!signal.aborted && !cursor && result.cursor && depth < (last?.depth ?? 1)) {
        result = await sportsPage(section, scope, since, signal, result.cursor);
        events = mergeEvents(events, result.events);
        depth++;
      }
      if (!cursor && !signal.aborted && section === 'Live now') {
        // Refresh the exact games missing from the new live list. A finished
        // match can move to Results before the outcome is resolved.
        const seen = new Set(events.map(e => e.id));
        const missing = prior.filter(e => !seen.has(e.id));
        const finished = missing.filter(e => e.state.ended || e.state.closed);
        const ids = missing.filter(e => !e.state.ended && !e.state.closed)
          .map(e => Number(e.id)).filter(id => Number.isSafeInteger(id) && id > 0);
        for (let i = 0; i < ids.length && !signal.aborted; i += 60) {
          const batch = ids.slice(i, i + 60);
          const check = await listCatalogEvents({ ids: batch, closed: 'any', pageSize: batch.length }, { signal }).firstPage();
          finished.push(...check.items.filter(e => batch.includes(Number(e.id)) && (e.state.ended || e.state.closed)));
        }
        events = mergeEvents(events, finished.slice(-60));
      }
      patch({ ...result, events, depth, pending: false, failure: undefined });
    } catch {
      patch({ pending: false, failure: cursor ? 'page' : 'refresh' });
    }
  }, [league, scope]);

  const refresh = useCallback(() => {
    anchor.current = new Date();
    for (const section of sections) void load(section);
  }, [load]);
  useEffect(() => {
    const active = requests.current;
    refresh();
    return () => {
      active.forEach(request => request.abort());
      active.clear();
    };
  }, [refresh]);

  const live = pages['Live now'];
  useFocusedAppStateInterval(() => {
    if (!live?.pending && !live?.failure) void load('Live now');
  }, 45_000);
  useFocusedAppStateInterval(() => setNow(Date.now()), 10_000, { runImmediately: true });
  const events = useMemo(() => {
    const rows = new Map<string, Match>();
    for (const name of ['Tournaments', 'Starting soon', 'Live now', 'Results'] as const) {
      for (const event of pages[name]?.events ?? []) rows.set(event.id, event);
    }
    return [...rows.values()];
  }, [pages]);
  return {
    directory, competition, pages, events, now, failed, load, refresh,
    retryDirectory: () => retry(n => n + 1),
  };
}
