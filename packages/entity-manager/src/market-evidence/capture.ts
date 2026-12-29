import { anchor, change, HOUR, MINUTE, missing, WEEK, time, windowEvidence, type Instrument, type Reason } from './anchors.js';
import { exactMapping, readSeries, type Adapters, type Series } from './providers.js';

export type Item = {
  entityId: string; itemId: string; revision: string;
  eventAt: number; ingestedAt: number; cutoff: number; predecessorAt: number | null;
};
export type Capture = {
  item: Item; assetIds: string[]; registry: Instrument[]; clock: () => number;
  adapters: Adapters; timeoutMs?: number;
};
const policy = 'item-market-v1';
const windows = ['1h','4h','24h','7d','previous'] as const;
type Window = typeof windows[number];

function evidence(item: Item, assetId: string, m: Instrument | undefined, series: Series, benchmark?: {
  mapping: Instrument; data: Series;
}) {
  const { cutoff, eventAt, predecessorAt } = item;
  const at = (t: number | null) => anchor(t, series.points, m?.schedule ?? 'continuous', series.failure);
  const end = at(cutoff), event = at(eventAt);
  const starts = [cutoff-HOUR, cutoff-4*HOUR, cutoff-24*HOUR, cutoff-WEEK, predecessorAt];
  const btcAt = (t: number | null) => benchmark && anchor(t, benchmark.data.points, benchmark.mapping.schedule, benchmark.data.failure);
  const btcEnd = btcAt(cutoff);
  const measurements = windows.map((period, i) => {
    const t = starts[i];
    const start = t == null ? anchor(null, [], 'continuous', 'no_predecessor') : at(t);
    const values = windowEvidence(start, end, series.points);
    const btcStart = btcAt(t);
    const reason: Reason = m?.kind !== 'crypto' ? 'not_applicable' : 'benchmark_missing';
    const matched = start.observedAt === btcStart?.observedAt && end.observedAt === btcEnd?.observedAt;
    const btcChange = !btcStart || !btcEnd ? missing(reason)
      : matched ? change(btcStart, btcEnd) : missing(btcStart.reason ?? btcEnd.reason ?? 'incomparable');
    const delta = values.changePct.value !== null && btcChange.value !== null
        ? { value: values.changePct.value - btcChange.value, reason: null }
        : missing(values.changePct.reason ?? btcChange.reason ?? 'incomparable');
    return [period, { ...values, btcStart, btcChange, differencePp: delta }] as const;
  });
  const reaction = change(event, end);
  return { version: 1 as const, policy, ...item, assetId, instrument: m && identity(m), event, end, reaction,
    benchmark: benchmark && { instrument: identity(benchmark.mapping), end: btcEnd },
    windows: Object.fromEntries(measurements) as Record<Window, typeof measurements[number][1]> };
}

function identity(m: Instrument) {
  const { assetId, provider, market, instrumentId, currency, baseUnit, venue, network, contract } = m;
  return { assetId, provider, market, instrumentId, currency, baseUnit, venue, network, contract };
}
export type Snapshot = ReturnType<typeof evidence>;

export async function captureItemMarketEvidence(input: Capture): Promise<Snapshot[]> {
  const { item, registry, adapters, clock } = input;
  const { eventAt, cutoff, ingestedAt, predecessorAt } = item;
  const valid = time(cutoff) && time(eventAt) && time(ingestedAt) && cutoff <= clock() &&
    eventAt <= cutoff && ingestedAt <= cutoff && (predecessorAt == null || time(predecessorAt) && predecessorAt < eventAt);
  const memo = new Map<string, Promise<Series>>();
  function read(m: Instrument) {
    let result = memo.get(m.assetId);
    if (!result) {
      // A seven-day 5m request fits below the 5,000 candle cap. Older event
      // or predecessor anchors get separate bounded lookups, never a newer substitute.
      const from = cutoff - WEEK - 10 * MINUTE;
      const ranges = [{ from, to: cutoff }];
      const targets = new Set([eventAt, predecessorAt, cutoff - WEEK, cutoff - 24 * HOUR,
        cutoff - 4 * HOUR, cutoff - HOUR, cutoff]);
      for (const target of targets) {
        if (!target) continue;
        const schedule = m.schedule;
        const session = schedule !== 'continuous' && target >= schedule.from && target < schedule.until
          ? schedule.sessions.filter(s => s.open <= target).at(-1) : undefined;
        const to = session ? Math.min(target, session.close) : target;
        if (to < from + 10 * MINUTE && !ranges.some(r => r.to === to))
          ranges.push({ from: to - 10 * MINUTE, to });
      }
      result = Promise.all(ranges.map(range => readSeries(m, range, adapters[m.provider], input.timeoutMs ?? 2500, clock)))
        .then(parts => {
          const merged = new Map<number, Series['points'][number]>();
          for (const { points } of parts) for (const p of points) {
            if ((merged.get(p.at)?.retrievedAt ?? 0) < p.retrievedAt) merged.set(p.at, p);
          }
          const points = [...merged.values()].sort((a,b) => a.at - b.at);
          return { points, failure: points.length ? undefined : parts.find(p => p.failure)?.failure };
        });
      memo.set(m.assetId, result);
    }
    return result;
  }
  return Promise.all([...new Set(input.assetIds.map(id => id.toLowerCase()))].map(async (id, i) => {
    const m = exactMapping(id, registry);
    if (!valid || !m || i >= 8) return evidence(item, id, m, { points: [], failure: !valid ? 'invalid_time' :
      i >= 8 ? 'budget' : registry.some(r => typeof r?.assetId === 'string' && r.assetId.toLowerCase() === id) ? 'ambiguous_mapping' : 'no_mapping' });
    const peers = m.kind === 'crypto' ? registry.filter(b => b?.kind === 'bitcoin' &&
      b.market === m.market && b.provider === m.provider && b.currency === m.currency && exactMapping(b.assetId, registry)) : [];
    const btc = peers.length === 1 ? peers[0] : null;
    const [data, benchmark] = await Promise.all([read(m), btc && read(btc)]);
    return evidence(item, id, m, data, btc && benchmark ? { mapping: btc, data: benchmark } : undefined);
  }));
}
