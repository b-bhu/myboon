import { useEffect, useMemo, useState } from 'react';
import type { StoryEvent } from './feed.types';
import { developmentKey } from './story-timeline';

const DAY = 86_400_000;
const midnight = () => Math.floor(Date.now() / DAY) * DAY;

// useStoryDetail owns ordering, revision deduplication, refresh and pagination.
// A direct link can add an out-of-page item. It must not end pagination early.
export function groupStoryDays(events: readonly StoryEvent[], selected: StoryEvent | undefined,
  detachedId: string | undefined, today: number) {
  const start = today - 13 * DAY;
  const opening = selected && developmentKey(selected);
  const groups = new Map<number, { id: string; text: string }[]>();
  let reachedStart = false;
  for (const event of events) {
    // A marker can open a later page without fetching the intervening rows.
    // Keep that item in Reports until normal paging reaches it.
    if (detachedId && event.id === detachedId) continue;
    const time = Date.parse(event.eventAt);
    if (!Number.isFinite(time) || time >= today + DAY) continue;
    if (time < start) {
      reachedStart = true;
      continue;
    }
    const id = developmentKey(event);
    if (id === opening) continue;
    const day = Math.floor(time / DAY) * DAY;
    const rows = groups.get(day) ?? [];
    rows.push({ id, text: event.report?.summary || event.text });
    groups.set(day, rows);
  }
  const days = Array.from(groups, ([time, rows]) => {
    const date = new Date(time);
    return {
      day: date.toISOString().slice(0, 10), rows,
      label: time === today ? 'Today' : time === today - DAY ? 'Yesterday' :
        date.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }),
      date: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
    };
  });
  return { days, reachedStart };
}

export function useStoryDays(events: readonly StoryEvent[], selected: StoryEvent | undefined,
  detachedId: string | undefined, active: boolean) {
  const [today, setToday] = useState(midnight);
  useEffect(() => {
    if (!active) return;
    if (today !== midnight()) { setToday(midnight()); return; }
    const timer = setTimeout(() => setToday(midnight()), today + DAY - Date.now() + 1);
    return () => clearTimeout(timer);
  }, [active, today]);
  return useMemo(() => groupStoryDays(events, selected, detachedId, today), [events, selected, detachedId, today]);
}
