import { useEffect, useState } from 'react';
import { peekHistory, readFeed, subscribeHistory } from './use-replay';
import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import type { MarketHistory } from '@myboon/shared/market-data';
import { timeMs, validIntent } from './inline-replay';
import { postAssets } from './timeline';

export const HOUR = 3_600_000;
export const HOURS = 48;

export function latestInstrument(items: TimelineUpdate[], selected?: TimelineUpdate) {
  const slug = items[0]?.entitySlug;
  if (!slug) return null;
  const instrument = 'coin:' + slug;
  // Older pages also contain evidence charts and venue pairs. Only a verified
  // subject-level coin qualifies. The reader must qualify on its own report.
  const candidates = selected ? [selected] : items;
  const attached = candidates.flatMap(post => {
    if (post.entitySlug !== slug) return [];
    const matches = postAssets(post).filter(asset => asset.assetKey === slug &&
      asset.instrumentId === instrument && validIntent(asset, post.publishedAt));
    return matches.length === 1 ? matches : [];
  });
  if (!attached.length) return null;
  const { symbol, displaySymbol } = attached[0]!;
  return { instrument, ticker: displaySymbol || (/^[A-Z0-9]{1,10}$/.test(symbol) ? symbol : '') };
}

// The public history endpoint returns (from, to]. Include the opening close.
export function latestPath(instrument: string, end: number) {
  const from = new Date(end - (HOURS + 1) * HOUR).toISOString();
  return '/market/history?' + new URLSearchParams({
    instrument, interval: '1h', currency: 'USD', from, to: new Date(end).toISOString(),
  });
}

export function completeSeries(data: MarketHistory | null, instrument: string, end: number, now = Date.now()) {
  const start = end - HOURS * HOUR;
  return !!data && data.instrument === instrument && data.interval === '1h' && data.currency === 'USD' &&
    data.coverage === 'complete' && !data.baseline && !data.opening && !data.baseAddress && !data.quoteAddress &&
    end % HOUR === 0 && end <= now && timeMs(data.asOf) >= end && timeMs(data.asOf) <= now + 10_000 &&
    timeMs(data.from) === start - HOUR && timeMs(data.to) === end &&
    Array.isArray(data.points) && data.points.length === HOURS + 1 &&
    data.points.every((p, i) => timeMs(p?.time) === start + i * HOUR && Number.isFinite(p.close) && p.close > 0);
}

export function nearestReport(items: TimelineUpdate[], at: number) {
  const distance = (i: number) => Math.abs(timeMs(items[i]!.publishedAt) - at);
  return items.reduce((best, _, i) => distance(i) < distance(best) ? i : best, 0);
}

export function firstClose(history: MarketHistory, publication: number) {
  if (publication < timeMs(history.points[0]!.time)) return undefined;
  return history.points.find(point => timeMs(point.time) >= publication);
}

export function useLatestHistory(instrument: string | undefined, end: number, active: boolean) {
  const path = instrument && Number.isFinite(end) ? latestPath(instrument, end) : null;
  const [result, setResult] = useState<{ path: string; history: MarketHistory | null }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!path || !instrument || !active) return;
    let current = true;
    const request = subscribeHistory(path, 'latest', data => data, async (url, signal) => {
      const history = await readFeed<MarketHistory>(url, signal);
      // Rejected reads leave the shared cache immediately so a retry can recover.
      if (!completeSeries(history, instrument, end)) throw new Error('Incomplete price history');
      return history;
    });
    request.promise.catch(() => null).then(history => {
      if (current) setResult({ path, history });
    });
    return () => { current = false; request.release(); };
  }, [active, path, instrument, end, attempt]);
  return {
    history: path ? peekHistory(path, 'latest') ?? (result?.path === path ? result.history : undefined) : undefined,
    retry: () => { setResult(undefined); retry(n => n + 1); },
  };
}
