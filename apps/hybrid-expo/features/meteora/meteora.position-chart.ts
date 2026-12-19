export type PositionBin = { binId: number; x: string; y: string; poolX: string; poolY: string };

/** Value both sides at the same current price. Heights are relative within
 * each layer. Group wide positions without changing the marker's domain. */
export function positionChart(bins: PositionBin[], lower: number, upper: number, active: number,
  decimalsX: number, decimalsY: number, price: number) {
  const width = upper - lower + 1;
  if (width < 1 || !Number.isSafeInteger(width) || !Number.isSafeInteger(active) ||
    bins.length !== width || !(price > 0) || !Number.isFinite(price)) return null;
  const count = Math.min(width, 90);
  const amounts = Array.from({ length: count }, () => ({ own: 0, pool: 0 }));
  const seen = new Set<number>();
  const rateX = price / 10 ** decimalsX, rateY = 1 / 10 ** decimalsY;
  for (const bin of bins) {
    const offset = bin.binId - lower;
    if (!Number.isInteger(offset) || offset < 0 || offset >= width || seen.has(offset)) return null;
    seen.add(offset);
    const values = [bin.x, bin.y, bin.poolX, bin.poolY].map(Number);
    if (values.some(n => !Number.isFinite(n) || n < 0)) return null;
    const row = amounts[Math.floor(offset * count / width)];
    row.own += values[0] * rateX + values[1] * rateY;
    row.pool += values[2] * rateX + values[3] * rateY;
  }
  const maxOwn = Math.max(...amounts.map(row => row.own));
  const maxPool = Math.max(...amounts.map(row => row.pool));
  // Valid bins with zero owner balances are a real, empty position.
  if (!maxOwn) return { empty: true, marker: null, current: 0, bars: [] };
  if (!maxPool) return null;
  const current = Math.floor((active - lower) * count / width);
  return {
    current, marker: active < lower || active > upper ? null : (current + 0.5) * 100 / count,
    bars: amounts.map(row => ({ own: row.own / maxOwn, pool: row.pool / maxPool })),
  };
}
