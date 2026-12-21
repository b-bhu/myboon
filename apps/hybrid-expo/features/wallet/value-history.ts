import type { WalletValuePage, WalletHistorySource, WalletHoldings } from '@myboon/shared/wallet-summary';
import type { historyWindow, Sample } from './token-history';
import type { WalletSourcesState } from './wallet.types';
import { isTotalPartial } from './wallet.totals';

export const sourceNames = {
  spot: 'Solana',
  meteora: 'Meteora',
  phoenix: 'Phoenix',
  pacifica: 'Pacifica',
  polymarket: 'Polymarket',
};

export function balanceCoverage(
  total: number | null,
  sources: WalletSourcesState,
  holdings?: WalletHoldings,
) {
  const unpriced = holdings?.items.filter((h) => h.valueUsd === null).length ?? 0;
  const noMarks = unpriced > 0 && unpriced === holdings?.items.length;
  const unknownSpot =
    total === 0 &&
    sources.spot.valueUsd === 0 &&
    (!holdings || noMarks || (!holdings.items.length && holdings.partial));
  const partial =
    !!unpriced ||
    isTotalPartial(sources) ||
    !!holdings?.partial ||
    !!holdings?.gaps.length ||
    holdings?.items.some((h) => h.freshness === 'stale') ||
    (sources.spot.valueUsd != null && !holdings);
  return { value: unknownSpot ? null : total, unpriced, partial };
}

export function historyPath(
  source: WalletHistorySource,
  address: string | null,
  w: ReturnType<typeof historyWindow>,
) {
  return address
    ? '/wallet/value-history?' +
        new URLSearchParams({
          [source === 'polymarket' ? 'evm' : 'solana']: address,
          source,
          interval: w.interval,
          from: new Date(w.start).toISOString(),
          to: new Date(w.end).toISOString(),
        })
    : null;
}

// Wallet buckets are stamped at their exclusive close. Require every requested source.
export function portfolioGrid(
  pages: (WalletValuePage | undefined)[],
  w: ReturnType<typeof historyWindow>,
): Sample[] {
  const maps = pages.map((p) => {
    const byDate = new Map<number, number>();
    if (p && p.interval === w.interval && p.coverage !== 'unavailable')
      for (const point of p.points) {
        const value = Number(point.valueUsd);
        if (point.valueUsd.trim() && Number.isFinite(value)) byDate.set(Date.parse(point.at), value);
      }
    return byDate;
  });
  return Array.from({ length: w.count }, (_, i) => {
    const time = w.start + (i + 1) * w.step;
    const values = maps.map((m) => m.get(time));
    const value =
      values.length && values.every((v) => v !== undefined) ? values.reduce((a, b) => a + b, 0) : null;
    return { time, value };
  });
}
