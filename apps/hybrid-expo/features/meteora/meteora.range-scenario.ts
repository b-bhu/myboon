// Display-only. Work in the displayed price orientation so the lower edge
// always corresponds to holding the displayed base token.
export function rangeScenario(min: number, max: number, current: number, move: number) {
  if (![min, max, current, move].every(Number.isFinite) || min <= 0 || max <= min || current <= 0) return null;
  const low = Math.min(min, current);
  const high = Math.max(max, current);
  const margin = (high - low) * 0.25;
  const start = Math.max(low / 2, low - margin);
  const end = high + margin;
  const price = current + move * (move < 0 ? current - start : end - current);
  const progress = Math.min(1, Math.max(0, (price - min) / (max - min)));
  return {
    price, inRange: price >= min && price <= max, baseShare: 1 - progress,
    marker: (price - start) / (end - start),
    lower: (min - start) / (end - start), upper: (max - start) / (end - start),
  };
}
