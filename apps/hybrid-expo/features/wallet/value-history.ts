import type { Holding, SpotSummary, WalletHoldings, WalletSummary } from '@myboon/shared/wallet-summary';
import { SOL_MINT } from '@myboon/shared/latest-updates';
import type { MarketHistory } from '@myboon/shared/market-data';
import { historyWindow, marketPath, type Period, type Sample } from './token-history';
import { atomic } from './asset-ownership';
import type { WalletSourcesState } from './wallet.types';

// Wallet holdings combines confirmed Helius inventory and optional CoinGecko
// enrichment. Only the former supplies the balance. Unknown gaps stay partial.
const marketGaps = new Set([
  'Market enrichment unavailable',
  'Market page unavailable',
  'Market page limit reached',
  'Some holdings have no public asset mapping',
  'Some market changes are unavailable or stale',
  'Provider quantity differs from confirmed holdings',
]);

// The summary has numeric UI units and no origin. Compare its decimal digits
// against raw units without rounding the detail through a JS number.
function sameQuantity(balance: number | null, item: Holding) {
  if (balance == null || !Number.isFinite(balance) || balance <= 0 ||
      typeof item.quantityRaw !== 'string' || !/^\d+$/.test(item.quantityRaw) ||
      !Number.isInteger(item.decimals) || item.decimals < 0 || item.decimals > 255) return false;
  const [digits, exponent = '0'] = String(balance).split('e');
  // For example, 1e-9 SOL at nine decimals is one lamport.
  return atomic(digits, item.decimals + Number(exponent)) === item.quantityRaw;
}

type MatchedUnits = Pick<Holding, 'mint' | 'symbol' | 'quantityRaw' | 'decimals'>;

function matchInventory(items: Holding[], spot: SpotSummary): MatchedUnits[] | null {
  if (spot.tokenCount !== spot.tokens.length || spot.tokenCount !== items.length) return null;
  const keys = new Set<string>();
  const byMint = new Map<string, Holding[]>();
  for (const item of items) {
    if (!item.mint || keys.has(item.assetKey) ||
        (item.kind === 'native' ? item.mint !== SOL_MINT || item.decimals !== 9 : item.kind !== 'spl') ||
        item.assetKey !== 'solana:' + item.kind + ':' + item.mint) return null;
    keys.add(item.assetKey);
    const bucket = byMint.get(item.mint) ?? [];
    bucket.push(item);
    byMint.set(item.mint, bucket);
  }
  // Equal native and wrapped SOL can trade places between reads. Only the
  // summary knows which label goes with its mark. Detail supplies units.
  const matched: MatchedUnits[] = [];
  for (const token of spot.tokens) {
    const bucket = byMint.get(token.mint);
    if (!bucket) return null;
    const index = bucket.findIndex((item) => sameQuantity(token.balance, item));
    if (index === -1) return null;
    const [{ quantityRaw, decimals }] = bucket.splice(index, 1);
    matched.push({ mint: token.mint, symbol: token.symbol, quantityRaw, decimals });
  }
  return matched;
}

type CoverageOptions = {
  summary?: WalletSummary | null;
  detailError?: string;
};

export function balanceCoverage(
  total: number | null,
  sources: WalletSourcesState,
  holdings?: WalletHoldings,
  { summary, detailError }: CoverageOptions = {},
) {
  const apps = summary?.apps;
  const spot = apps?.spot.summary;
  const items = holdings?.items ?? [];
  const matched = spot && holdings ? matchInventory(items, spot) : null;
  const gaps = holdings?.gaps ?? [];
  const inventoryIncomplete = sources.spot.status !== 'idle' && (
    !holdings || !!detailError || (holdings.partial && !gaps.length) ||
    gaps.some((reason) => !marketGaps.has(reason)) || (!!spot && !matched)
  );

  // Retained detail may describe an older wallet inventory. Use its units
  // only for matching unmarked summary rows, otherwise use summary evidence.
  const unpricedItems = matched && spot
    ? matched.filter((_, i) => !Number.isFinite(spot.tokens[i].valueUsd))
    : summary === undefined && !detailError ? items.filter((item) => item.valueUsd === null) : [];
  const missingMarks = !matched && spot ? spot.tokens.filter((t) => !Number.isFinite(t.valueUsd)) : [];
  const hasUnpriced = unpricedItems.length > 0 || missingMarks.length > 0;
  // An empty venue alongside unmarked tokens doesn't prove a zero-valued
  // portfolio. A genuine zero mark, zero-valued position or net zero does.
  const hasMarkedSpot = spot
    ? spot.tokens.some((t) => Number.isFinite(t.valueUsd))
    : items.some((h) => h.valueUsd !== null);
  const active = Object.values(sources).filter((s) => s.status !== 'idle');
  const measuredHolding =
    active.some((source) => Number.isFinite(source.valueUsd) && source.valueUsd !== 0) ||
    (sources.spot.valueUsd !== null && hasMarkedSpot) ||
    (sources.phoenix.valueUsd !== null && !!apps?.phoenix.summary?.positionCount) ||
    (sources.meteora.valueUsd !== null && !!apps?.meteora.summary?.poolCount) ||
    (sources.polymarket.valueUsd !== null && !!apps?.polymarket.summary?.openPositionCount);
  const unknown = total === 0 && (hasUnpriced || !!spot?.tokenCount) && !measuredHolding;
  const incomplete = active.some(
    (s) => s.status === 'failed' || !Number.isFinite(s.valueUsd) || s.resolvedAt === null,
  );
  const partial = inventoryIncomplete || incomplete || hasUnpriced;
  const stale = active.filter((s) => s.status === 'stale' && Number.isFinite(s.valueUsd));
  const dates = stale.map((s) => s.resolvedAt ?? 0);
  const validDates = dates.every((at) => at > 0 && Number.isFinite(new Date(at).getTime()));
  const staleLabel = !stale.length
    ? ''
    : validDates
      ? 'Stale · ' + new Date(Math.min(...dates)).toLocaleString()
      : 'Stale';
  return {
    value: unknown || !Number.isFinite(total) ? null : total,
    partial,
    unpriced: unpricedItems.length,
    unpricedItems,
    missingMarks,
    hasUnpriced,
    staleLabel,
    partialLabel: inventoryIncomplete || incomplete ? 'Partial balance' : '',
  };
}

export type PortfolioBalance = {
  text: string;
  cue: 'Stale' | 'Partial' | 'Resolving' | 'Scoped' | '';
  status: string;
};

export function compactBalanceLabel(balance: PortfolioBalance | null, hidden: boolean) {
  const text = hidden
    ? 'Portfolio balance hidden'
    : balance
      ? [balance.text, balance.status].filter(Boolean).join('. ')
      : 'Portfolio';
  return text + '. Return to portfolio overview';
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
