import type { MarketCandle, StoryMarker } from '@myboon/shared/stories';
import type { StoryEvent } from './feed.types';

export type ReportChart = {
  entityId?: string;
  instrument?: { assetId: string; provider: 'hyperliquid' | 'coingecko'; instrumentId: string };
  events: StoryEvent[];
  selected?: StoryEvent;
  selectionRevision: number;
  detachedId?: string;
  hasMore: boolean;
  open: (itemId: string, occurredAt: string, signal: AbortSignal) => Promise<boolean>;
};

export function reportMarker(event?: StoryEvent): StoryMarker | null {
  const id = event?.itemId ?? event?.id;
  if (!event || !id) return null;
  return { id: 'development:' + id, developmentId: id, kind: 'development', occurredAt: event.eventAt,
    text: event.report?.headline ?? event.originalTitle ?? event.text };
}

/** Legacy markers are an index for older items only. Never display a Latest
 * headline or bind a report by matching timestamp, ticker or text. */
export function reportMarkers(events: StoryEvent[], older: StoryMarker[], detachedId?: string) {
  const byId = new Map<string, StoryMarker>();
  let oldest = Infinity;
  for (const event of events) {
    const marker = reportMarker(event);
    if (!marker) continue;
    byId.set(marker.id, marker);
    if (event.id !== detachedId) oldest = Math.min(oldest, Date.parse(marker.occurredAt));
  }
  for (const { developmentId, occurredAt } of older) {
    if (!developmentId || !Number.isFinite(oldest) || Date.parse(occurredAt) > oldest) continue;
    const id = 'development:' + developmentId;
    if (!byId.has(id)) byId.set(id, { id, developmentId, kind: 'development', occurredAt, text: 'Open report' });
  }
  return [...byId.values()];
}

export function reportTime(ms: number) {
  const stamp = new Date(ms).toISOString();
  return stamp.slice(0, 10) + ' ' + stamp.slice(11, ms % 1000 ? 23 : 19) + ' UTC';
}

/** Only a completed close is observable here. A gap has no event price. */
export function firstLaterClose(candles: MarketCandle[], occurred: number, step: number) {
  if (!candles.length || occurred < candles[0]!.timeMs) return;
  const first = candles.find(row => row.timeMs + step > occurred);
  if (first) return { observedAt: first.timeMs + step, price: first.close };
}

// A fixed sample count keeps the density steady as the candle duration changes.
export const storyRanges = [
  { interval: '5m', hours: 1 / 12 },
  { interval: '1h', hours: 1 },
  { interval: '4h', hours: 4 },
  { interval: '1d', hours: 24 },
].map(({ interval, hours }) => ({ key: interval, label: interval, interval, count: 48, hours }));

export const spotRanges = storyRanges.filter(range => range.interval !== '5m');

export function rangeForEvent(ranges: typeof storyRanges, current: typeof storyRanges[number], occurred: number, now: number) {
  const covers = (range: typeof current) => {
    const step = range.hours * 3600000;
    const end = Math.floor(now / step) * step;
    return occurred >= end - range.count * step && occurred < end;
  };
  // A newer event may already have a close at a shorter interval.
  return covers(current) ? current : ranges.find(covers) ?? current;
}

export function selectedMarker(groups: { items: StoryMarker[] }[], selected: StoryMarker | null) {
  if (!selected) return { group: -1, event: undefined };
  const find = (matches: (item: StoryMarker) => boolean) => {
    const group = groups.findIndex(g => g.items.some(matches));
    return { group, event: groups[group]?.items.find(matches) };
  };
  const exact = find(item => item.id === selected.id);
  if (exact.event || !selected.developmentId) return exact;
  return find(item => item.developmentId === selected.developmentId);
}

const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function storyChartTime(ms: number, part: 'date' | 'time' | 'axis' | 'event' = 'event') {
  const d = new Date(ms);
  if (!Number.isFinite(ms)) return '—';
  const day = d.getUTCDate() + ' ' + month[d.getUTCMonth()];
  const clock = String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
  if (part === 'date') return day;
  if (part === 'time') return clock;
  if (part === 'axis') return day + ' ' + clock;
  return day + ' · ' + clock + ' UTC';
}

export function containingCandle(candles: MarketCandle[], time: number, step: number) {
  return candles.findIndex(candle => time >= candle.timeMs && time < candle.timeMs + step);
}

export function clusterMarkers(markers: StoryMarker[], candles: MarketCandle[], step: number, width: number,
  selectedId?: string) {
  const groups: { at: number; items: StoryMarker[] }[] = [];
  const overlaps = (left: number, right: number) =>
    left === right || (right - left) * (width - 36) / (candles.length - 1) < 44;
  for (const marker of [...markers].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt) ||
    (a.developmentId ?? a.id).localeCompare(b.developmentId ?? b.id))) {
    const at = containingCandle(candles, Date.parse(marker.occurredAt), step);
    if (at < 0) continue;
    const last = groups.at(-1);
    if (last && overlaps(last.at, at)) {
      last.items.push(marker);
      // The active group points at the selected candle. Keep subsequent hit
      // targets clear of that position when nearby buckets share a control.
      if (marker.developmentId && marker.developmentId === selectedId) last.at = at;
    }
    else groups.push({ at, items: [marker] });
  }
  return groups;
}
