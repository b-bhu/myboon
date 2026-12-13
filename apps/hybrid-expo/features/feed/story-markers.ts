import type { MarketCandle, StoryMarker } from '@myboon/shared/stories';

export const storyRanges = [
  { label: '24h', interval: '1h', count: 24, hours: 1 },
  { label: '7d', interval: '1h', count: 168, hours: 1 },
  { label: '30d', interval: '4h', count: 180, hours: 4 },
  { label: '90d', interval: '1d', count: 90, hours: 24 },
  { label: '1y', interval: '1d', count: 365, hours: 24 },
];
export function containingCandle(candles: MarketCandle[], time: number, step: number) {
  return candles.findIndex(candle => time >= candle.timeMs && time < candle.timeMs + step);
}

export function clusterMarkers(markers: StoryMarker[], candles: MarketCandle[], step: number, width: number) {
  const groups: { at: number; items: StoryMarker[] }[] = [];
  for (const marker of [...markers].reverse()) {
    const at = containingCandle(candles, Date.parse(marker.occurredAt), step);
    if (at < 0) continue;
    const last = groups.at(-1);
    if (last && (at - last.at) * width / (candles.length - 1) < 36) last.items.push(marker);
    else groups.push({ at, items: [marker] });
  }
  return groups;
}
