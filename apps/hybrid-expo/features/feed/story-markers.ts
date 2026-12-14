import type { MarketCandle, StoryMarker } from '@myboon/shared/stories';

// A fixed sample count keeps the density steady as the candle duration changes.
export const storyRanges = [
  { interval: '5m', hours: 1 / 12 },
  { interval: '1h', hours: 1 },
  { interval: '4h', hours: 4 },
  { interval: '1d', hours: 24 },
].map(({ interval, hours }) => ({ key: interval, label: interval, interval, count: 48, hours }));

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
