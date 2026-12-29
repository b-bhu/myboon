import type { MarketLevel } from './market-chart.types';
import { clamp } from './market-chart.viewport';

export function validLevels(levels: readonly MarketLevel[] = []) {
  const ids = new Set<string>();
  return levels.filter(level => {
    if (typeof level?.id !== 'string' || !level.id.trim() || typeof level.label !== 'string' ||
      !level.label.trim() || level.label.length > 32 || typeof level.accessibilityLabel !== 'string' ||
      !level.accessibilityLabel.trim() || (level.tone !== undefined &&
        !['accent', 'positive', 'negative', 'neutral'].includes(level.tone)) ||
      !Number.isFinite(level.value) || ids.has(level.id)) return false;
    ids.add(level.id);
    return true;
  });
}

/** Reserve the primary badge first. Only badge positions move, never guide coordinates. */
export function levelLayout(levels: readonly MarketLevel[], y: (value: number) => number,
  bottom: number, spacing: number, primaryY: number | null) {
  const sorted = [...levels].sort((a, b) => b.value - a.value || a.id.localeCompare(b.id));
  const result: { level: MarketLevel; raw: number; badge: number | null; arrow: string }[] = [];
  let next = spacing / 2;
  const last = bottom - spacing / 2;
  for (let i = 0; i < sorted.length; i++) {
    const level = sorted[i];
    const raw = y(level.value);
    const remaining = sorted.length - i - 1;
    let badge = clamp(raw, next, last - remaining * spacing);
    if (primaryY !== null && Math.abs(primaryY - badge) < spacing) {
      badge = primaryY - spacing >= next ? primaryY - spacing : primaryY + spacing;
    }
    result.push({ level, raw, badge: badge <= last ? badge : null,
      arrow: raw < 0 ? '↑ ' : raw > bottom ? '↓ ' : '' });
    next = badge + spacing;
  }
  return result;
}
