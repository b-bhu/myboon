import type { WalletHoldings } from '@myboon/shared/wallet-summary';
import type { MarketHistory } from '@myboon/shared/market-data';
import { historyWindow, marketPath, type Period, type Sample } from './token-history';
import type { WalletSourcesState } from './wallet.types';
import { isTotalPartial } from './wallet.totals';

export function balanceCoverage(
  total: number | null,
  sources: WalletSourcesState,
  holdings?: WalletHoldings,
) {
  const unpriced = holdings?.items.filter((h) => h.valueUsd === null).length ?? 0;
  const unknown =
    total === 0 &&
    sources.spot.valueUsd === 0 &&
    holdings &&
    (unpriced > 0 || holdings.partial) &&
    !holdings.items.some((h) => h.valueUsd !== null);
  const partial =
    !!unpriced ||
    isTotalPartial(sources) ||
    !!holdings?.partial ||
    !!holdings?.gaps.length ||
    holdings?.items.some((h) => h.freshness === 'stale') ||
    (sources.spot.valueUsd != null && !holdings) ||
    Object.values(sources).some((s) => s.status === 'resolved' && s.valueUsd === null);
  return { value: unknown ? null : total, unpriced, partial };
}

const instrument = 'coin:solana';
export function solWindow(period: Period, now: number) {
  const w = historyWindow(period, now);
  // The first close is the comparison baseline, not the first period return.
  const start = w.start - w.step;
  const all = period === 'All';
  const path = all
    ? '/market/history?instrument=coin%3Asolana&currency=USD&range=all'
    : marketPath(instrument, { ...w, start });
  return { ...w, start, all, path };
}

export function solSeries(data: MarketHistory | null, w: ReturnType<typeof solWindow>) {
  const invalid = () => {
    throw new Error('Invalid SOL market history');
  };
  if (
    !data ||
    data.instrument !== instrument ||
    data.currency !== 'USD' ||
    data.interval !== w.interval ||
    !Array.isArray(data.points) ||
    !['complete', 'partial'].includes(data.coverage) ||
    typeof data.attribution !== 'string' ||
    !Number.isFinite(Date.parse(data.asOf)) ||
    Date.parse(data.to) !== w.end
  )
    return invalid();
  const start = Date.parse(data.from);
  if (
    !Number.isFinite(start) ||
    start % w.step ||
    start > w.end ||
    (!w.all && start !== w.start) ||
    (w.all && start < Date.UTC(1970, 0))
  )
    return invalid();
  const prices = new Map<number, number>();
  let previous = start;
  for (const point of data.points) {
    const time = Date.parse(point?.time);
    if (
      !Number.isFinite(time) ||
      time % w.step ||
      time <= previous ||
      time > w.end ||
      !Number.isFinite(point.close) ||
      point.close < 0
    )
      return invalid();
    if (w.all && !prices.size && time !== start + w.step) return invalid();
    prices.set(time, point.close);
    previous = time;
  }
  const count = (w.end - start) / w.step;
  const grid: Sample[] = prices.size
    ? Array.from({ length: count }, (_, i) => {
        const time = start + (i + 1) * w.step;
        return { time, value: prices.get(time) ?? null };
      })
    : [];
  const first = grid[0]?.value,
    last = grid.at(-1)?.value;
  const delta = prices.size >= 2 && first && last != null ? (last / first - 1) * 100 : null;
  return {
    grid,
    delta,
    latest: prices.size ? { time: previous, value: prices.get(previous)! } : undefined,
    size: prices.size,
    incomplete: prices.size < count || data.coverage === 'partial',
    attribution: data.attribution,
  };
}
