import { NO_DATA, formatUsdCompact } from '@/lib/format';

export const windows = ['6h', '12h', '24h'] as const;
export type Window = (typeof windows)[number];
export const tabs = ['Markets', 'Movers', 'Saved'] as const;
export const classes = { all: 'All', crypto: 'Crypto', stocks: 'Stocks', fx: 'FX', commodities: 'Commodities' };
export type Filters = { asset: keyof typeof classes; direction: 'Both' | 'Gainers' | 'Losers'; minimum: number };
export const defaults: Filters = { asset: 'all', direction: 'Both', minimum: 0 };
export type Column = 'market' | 'change' | 'price' | 'volume' | 'oi';
export type Sort = { key: Column; asc: boolean };
export type Options = {
  tab: (typeof tabs)[number];
  window: Window;
  search: string;
  filters: Filters;
  sort?: Sort;
};
export const initial: Options = { tab: 'Markets', window: '24h', search: '', filters: defaults };

const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const num = (v: unknown, signed = false) =>
  typeof v === 'number' && Number.isFinite(v) && (signed || v >= 0) ? v : null;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const time = (v: unknown) => (num(v) && Number.isSafeInteger(v) ? Number(v) : null);
const series = (v: unknown) =>
  Array.from({ length: 25 }, (_, i) => (Array.isArray(v) && v.length === 25 ? num(v[i]) : null));
function metrics(value: unknown) {
  const r = obj(value);
  return { change: num(r.changePct, true), volume: num(r.volumeUsd), partial: r.coverage !== 'complete' };
}
export function parseDiscovery(input: unknown) {
  const body = obj(input),
    catalog = time(body.catalogAsOfMs),
    comparison = body.seriesStepMs === 3600000 ? time(body.comparisonAsOfMs) : null;
  if (!catalog || !Array.isArray(body.markets) || !body.markets.length) throw Error('Phoenix catalog unavailable');
  const ids = new Set<string>(),
    seen = new Set<string>(),
    ambiguous = new Set<string>();
  const markets = body.markets.map((item) => {
    const r = obj(item),
      id = text(r.marketId),
      label = text(r.displaySymbol) || text(r.venueSymbol),
      symbol = text(r.symbol).toUpperCase();
    if (!id || !label || ids.has(id)) throw Error('Invalid Phoenix listing');
    ids.add(id);
    const routeKey = normalize((text(r.venueSymbol) || label).replace(/-PERP$/i, ''));
    // Check both the native ticker and the routed app key, including
    // collisions hidden by a search or filter.
    for (const key of new Set([routeKey, normalize(symbol.replace(/-PERP$/i, ''))])) {
      if (seen.has(key)) ambiguous.add(key);
      seen.add(key);
    }
    const data = obj(r.windows);
    return {
      id,
      label,
      name: text(r.name) || label,
      asset: text(r.assetClass) || 'unknown',
      symbol,
      routeKey,
      leverage: num(r.maxLeverage) || null,
      icon: text(r.iconPath) || null,
      stats: r.statsFreshness === 'missing' ? null : time(r.statsAsOfMs),
      stale: r.statsFreshness === 'stale',
      mark: num(r.latestMark),
      oi: num(r.openInterestUsd),
      points: series(r.markSeries),
      metrics: { '6h': metrics(data['6h']), '12h': metrics(data['12h']), '24h': metrics(data['24h']) },
    };
  });
  return {
    catalog,
    catalogStale: body.catalogFreshness === 'stale',
    comparison,
    markets: markets.map((m) => ({
      ...m,
      route:
        !ambiguous.has(m.routeKey) &&
        /^[A-Z0-9]+-PERP$/.test(m.symbol) &&
        normalize(m.symbol.slice(0, -5)) === m.routeKey
          ? m.symbol
          : null,
    })),
  };
}
export type Snapshot = ReturnType<typeof parseDiscovery>;
const valid = (stamp: number | null, age: number, now: number) =>
  stamp !== null && stamp <= now && now - stamp <= age;
export function freshness(s: Snapshot | null, now: number) {
  return {
    available: valid(s?.catalog ?? null, 1800000, now),
    stale: s?.catalogStale || !valid(s?.catalog ?? null, 300000, now),
    comparison: valid(s?.comparison ?? null, 300000, now),
  };
}
export function selectedSort(o: Options): Sort {
  return o.sort ?? { key: o.tab === 'Movers' ? 'change' : 'volume', asc: false };
}
export function select(s: Snapshot | null, o: Options, saved: ReadonlySet<string>, now: number) {
  const { available, comparison } = freshness(s, now);
  const sort = selectedSort(o),
    q = normalize(o.search),
    f = o.filters;
  const rows = (available && s ? s.markets : []).flatMap((m) => {
    if (
      (o.tab === 'Saved' && !saved.has(m.id)) ||
      (f.asset !== 'all' && m.asset !== f.asset) ||
      ![m.label, m.name, m.symbol].some((t) => normalize(t).includes(q))
    )
      return [];
    const { change, volume, partial } = comparison ? m.metrics[o.window] : metrics(null);
    if (
      (o.tab === 'Movers' && change === null) ||
      (f.direction === 'Gainers' && (change === null || change <= 0)) ||
      (f.direction === 'Losers' && (change === null || change >= 0)) ||
      (f.minimum > 0 && (volume === null || volume < f.minimum))
    )
      return [];
    const live = valid(m.stats, 120000, now);
    const points = comparison ? m.points.slice(-1 - parseInt(o.window, 10)) : [];
    const price = live ? m.mark : null,
      oi = live ? m.oi : null;
    return [
      {
        ...m,
        market: normalize(m.label),
        change,
        volume,
        price,
        oi,
        points,
        partial,
        stale: live && (m.stale || !valid(m.stats, 30000, now)),
      },
    ];
  });
  const value = (r: (typeof rows)[number]) =>
    o.tab === 'Movers' && sort.key === 'change' && r.change !== null ? Math.abs(r.change) : r[sort.key];
  return rows.sort((a, b) => {
    const x = value(a),
      y = value(b);
    if (x === y) return a.label.localeCompare(b.label) || a.id.localeCompare(b.id);
    if (x === null || y === null) return x === null ? 1 : -1;
    return (x < y ? -1 : 1) * (sort.asc ? 1 : -1);
  });
}
export type Row = ReturnType<typeof select>[number];
export function nextSort(o: Options, key: Column): Sort {
  const active = selectedSort(o);
  return { key, asc: key === active.key ? !active.asc : key === 'market' };
}
export function summary(f: Filters) {
  return [
    f.asset !== 'all' && classes[f.asset],
    f.direction !== 'Both' && f.direction,
    f.minimum > 0 && '≥ ' + formatUsdCompact(f.minimum).replace('.0', ''),
  ].filter(Boolean);
}
export const delta = (v: number | null) => (v === null ? NO_DATA : (v > 0 ? '+' : '') + v.toFixed(2) + '%');
export function price(v: number | null, fx: boolean) {
  if (v === null) return NO_DATA;
  return (
    (fx ? '' : '$') +
    v.toLocaleString('en-US', {
      maximumFractionDigits: Math.min(15, Math.max(fx ? 5 : 2, v > 0 ? 5 - Math.floor(Math.log10(v)) : 0)),
    })
  );
}
export function spark(points: (number | null)[]) {
  const values = points.filter((p): p is number => p !== null);
  const min = Math.min(...values),
    span = Math.max(...values) - min;
  return points
    .map((v, i) =>
      v === null
        ? ''
        : (points[i - 1] == null ? 'M' : 'L') +
          (i * 96) / (points.length - 1) +
          ' ' +
          (span ? 17 - (15 * (v - min)) / span : 9),
    )
    .join(' ');
}
