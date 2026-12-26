import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import type { MarketCandle, MarketChartViewport } from '../charts/market-chart.types';
import { freshness, price, type Snapshot } from './discovery/model';
import type { PhoenixMarket } from './phoenix.api';

let catalog: Snapshot | null = null;
export function rememberCatalog(snapshot: Snapshot | null) {
  catalog = snapshot;
}
export function selectedCatalog(id?: string) {
  return id && catalog && !freshness(catalog, Date.now()).stale ? catalog : null;
}

export function verifyListing(snapshot: Snapshot, market: PhoenixMarket, route: string, id?: string) {
  const rows = snapshot.markets.filter((m) => m.route === route);
  const key = market.metadata.marketPubkey;
  if (
    freshness(snapshot, Date.now()).stale ||
    rows.length !== 1 ||
    !key ||
    rows[0].id !== 'phoenix:' + key ||
    (id !== undefined && id !== rows[0].id) ||
    market.symbol.toUpperCase() !== route ||
    market.venueSymbol + '-PERP' !== route
  ) {
    throw Error('Unverified Phoenix listing');
  }
  return rows[0];
}

export const step = 300_000;
export const cutoff = (now: number) => Math.floor(now / step) * step;

export function dayRange(rows: unknown[], end: number) {
  const seen = new Map<number, { high: number; low: number }>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const { time, externalSource, mark } = row as Record<string, unknown>;
    if (externalSource != null || typeof time !== 'number' || !mark || typeof mark !== 'object') continue;
    const ms = time < 1e11 ? time * 1000 : time;
    if (ms % step || ms < end - 86400000 || ms >= end) continue;
    const { high, low, open, close } = mark as Record<string, number>;
    if (
      ![high, low, open, close].every((n) => Number.isFinite(n) && n > 0) ||
      low > Math.min(open, close) ||
      high < Math.max(open, close)
    )
      continue;
    seen.set(ms, { high, low });
  }
  if (seen.size !== 288) return null;
  const bars = [...seen.values()];
  return { high: Math.max(...bars.map((b) => b.high)), low: Math.min(...bars.map((b) => b.low)) };
}

export function changes(mark: number | null, previous: number | null | undefined, fx: boolean) {
  if (
    !mark ||
    mark < 0 ||
    !previous ||
    previous < 0 ||
    !Number.isFinite(previous) ||
    !Number.isFinite((mark / previous) * 100)
  )
    return null;
  const diff = mark - previous;
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : '';
  return {
    diff,
    amount: sign + price(Math.abs(diff), fx),
    percent: sign + Math.abs((diff / previous) * 100).toFixed(2) + '%',
  };
}

const subjects = new Map(
  Object.entries({
    BTC: 'bitcoin',
    SOL: 'solana',
    NVDA: 'nvidia',
    NET: 'cloudflare',
    ANT: 'anthropic',
    COIN: 'coinbase',
    ETH: 'ethereum',
  }),
);
export const subject = (symbol: string) => subjects.get(symbol);
export function visibleRange(view: MarketChartViewport | null, duration: number) {
  if (view?.startTimeMs == null || view.endTimeMs == null) return null;
  return { from: view.startTimeMs, to: view.endTimeMs + duration };
}

const REPORT_LIMIT = 10;
export async function reports(
  slug: string,
  from: number,
  to: number,
  signal: AbortSignal,
  read: (
    params: URLSearchParams,
    signal: AbortSignal,
  ) => Promise<{ updates: TimelineUpdate[]; nextCursor: string | null }>,
) {
  const seen = new Set<string>();
  const items = new Map<string, TimelineUpdate>();
  const params = new URLSearchParams({
    entitySlug: slug,
    limit: String(REPORT_LIMIT),
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
  });
  while (!signal.aborted) {
    const { updates, nextCursor } = await read(new URLSearchParams(params), signal);
    for (const item of updates) {
      const ms = Date.parse(item.publishedAt);
      if (item.entitySlug === slug && ms >= from && ms < to) items.set(item.id, item);
    }
    // Timeline pages are newest first, including ties by ID.
    if (items.size >= REPORT_LIMIT || !nextCursor) break;
    if (seen.has(nextCursor)) throw Error('Repeated timeline cursor');
    seen.add(nextCursor);
    params.set('cursor', nextCursor);
  }
  if (signal.aborted) throw Error('Cancelled');
  const micros = (item: TimelineUpdate) =>
    Date.parse(item.publishedAt) * 1000 +
    Number((item.publishedAt.match(/\.(\d+)/)?.[1] ?? '').padEnd(6, '0').slice(3, 6));
  return [...items.values()]
    .sort((a, b) => micros(b) - micros(a) || b.id.localeCompare(a.id))
    .slice(0, REPORT_LIMIT);
}

export function groupReports(items: TimelineUpdate[], candles: readonly MarketCandle[], duration: number) {
  const groups = new Map<number, TimelineUpdate[]>();
  // The chart adapter supplies ascending, unique starts. Use the actual starts,
  // including any shortened session, and never bridge a gap.
  const visible = items.flatMap((item) => {
    const published = Date.parse(item.publishedAt);
    let lo = 0,
      hi = candles.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (candles[mid].timeMs <= published) lo = mid + 1;
      else hi = mid;
    }
    const time = candles[lo - 1]?.timeMs;
    if (time == null || published >= time + duration) return [];
    const group = groups.get(time) ?? [];
    group.push(item);
    groups.set(time, group);
    return [{ item, time }];
  });
  return { visible, groups, gap: visible.length < items.length };
}

export function reportIndex(visible: ReturnType<typeof groupReports>['visible'], selected: string | null) {
  return Math.max(
    0,
    visible.findIndex((row) => row.item.id === selected),
  );
}

export function nextMarkerPost(posts: TimelineUpdate[], selected?: string) {
  return posts[(posts.findIndex((p) => p.id === selected) + 1) % posts.length];
}
