import type { StoryMarker } from '@myboon/shared/stories';
import type { StoryEvent } from './feed.types';

/** Older payloads lack IDs. Keep their keys stable when a new head shifts positions. */
export function developmentKey(event: StoryEvent) {
  return event.id ? 'development:' + event.id : 'legacy:' + JSON.stringify([event.eventAt, event.text]);
}

/** Keep copy and evidence together. A fresh read at the same revision may
 * withdraw citations. Revision strings can exceed Number.MAX_SAFE_INTEGER. */
export function reportHistory(events: readonly StoryEvent[]) {
  const items = new Map<string, StoryEvent>();
  for (const event of events) {
    const key = developmentKey(event);
    const previous = items.get(key)?.revision;
    const next = event.revision;
    if (previous && next && (previous.length > next.length ||
        (previous.length === next.length && previous > next))) continue;
    items.set(key, event);
  }
  return [...items.values()].sort((a, b) => Date.parse(b.eventAt) - Date.parse(a.eventAt));
}

/** Keep the development's identity and copy when a chart update links to it. */
export function mergeTimeline(events: readonly StoryEvent[], markers: readonly StoryMarker[]) {
  const rows: StoryMarker[] = [];
  const ids = new Map<string, number>();
  const developments = new Map<string, number>();
  function add(row: StoryMarker) {
    const index = ids.get(row.id) ?? (row.developmentId ? developments.get(row.developmentId) : undefined) ?? rows.length;
    ids.set(row.id, index);
    if (row.developmentId) developments.set(row.developmentId, index);
    const existing = rows[index];
    if (!existing) rows.push(row);
    else if (row.updateId && !existing.updateId) rows[index] = { ...existing, updateId: row.updateId };
  }
  events.forEach((event) => add({
    id: developmentKey(event),
    kind: 'development', developmentId: event.id, text: event.text, occurredAt: event.eventAt,
  }));
  markers.forEach(add);
  // Parse once per event, including for long chart ranges.
  return rows.map(row => ({ row, time: Date.parse(row.occurredAt) }))
    .sort((a, b) => b.time - a.time).map(entry => entry.row);
}

export const timelinePageSize = 20;
export const storyPageSize = 15;

/** Follow explicit chart selections until the reader takes over paging. */
export function timelinePage(rows: StoryMarker[], requested: number | null, selected: StoryMarker | null) {
  const index = selected ? rows.findIndex(row => row.id === selected.id ||
    (!!selected.developmentId && row.developmentId === selected.developmentId)) : -1;
  const last = Math.max(0, Math.ceil(rows.length / timelinePageSize) - 1);
  const page = Math.max(0, Math.min(requested ?? Math.floor(index / timelinePageSize), last));
  const start = page * timelinePageSize;
  return {
    page, hasEarlier: page < last, selectedId: rows[index]?.id,
    items: rows.slice(start, start + timelinePageSize),
  };
}
