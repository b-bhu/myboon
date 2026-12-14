import type { MarketCandle, StoryMarker } from '@myboon/shared/stories';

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

export function clusterMarkers(markers: StoryMarker[], candles: MarketCandle[], step: number, width: number) {
  const groups: { at: number; items: StoryMarker[] }[] = [];
  for (const marker of [...markers].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))) {
    const at = containingCandle(candles, Date.parse(marker.occurredAt), step);
    if (at < 0) continue;
    const last = groups.at(-1);
    if (last && (at - last.at) * (width - 36) / (candles.length - 1) < 44) last.items.push(marker);
    else groups.push({ at, items: [marker] });
  }
  return groups;
}
