import type { MarketCandle, StoryMarker } from '@myboon/shared/stories';
import { validateMarketCandle } from '../charts/market-chart.normalization';
import { storyRanges, type ReportChart } from './story-markers';

type Range = typeof storyRanges[number];
type Chart = {
  candles: MarketCandle[];
  from: string;
  to: string;
  // Undefined until the entire marker response has loaded. [] is a confirmed empty window.
  markers?: StoryMarker[];
  markerRevision?: number;
};
export type ChartCache = ReadonlyMap<string, Chart>;
const capacity = 3 * storyRanges.length; // Three ranked markets per story.

export function chartKey(slug: string, symbol: string, range: Range, scope?: Pick<ReportChart, 'entityId' | 'instrument'>) {
  const { entityId, instrument } = scope ?? {};
  return JSON.stringify([slug, symbol, range.label, range.interval, range.hours, range.count,
    entityId, instrument?.assetId, instrument?.provider, instrument?.instrumentId]);
}

export function matchingInstrument(symbol: string, instrument?: ReportChart['instrument']) {
  if (!instrument) return true;
  return instrument.provider === 'coingecko'
    ? symbol === 'coin:' + instrument.instrumentId
    : !symbol.startsWith('coin:') && symbol === instrument.instrumentId;
}

// Global OHLC may publish the last close just after a UTC boundary.
function ageLimit(step: number, spot: boolean) {
  return step * 2 + (spot ? (step === 86_400_000 ? 40 : 20) * 60_000 : 0);
}

export function currentChart(cache: ChartCache, key: string, now: number, step: number, spot = false) {
  const entry = cache.get(key);
  if (!entry) return;
  const age = now - entry.candles.at(-1)!.timeMs;
  return age >= step && age <= ageLimit(step, spot) ? entry : undefined;
}

export function closedWindow(series: MarketCandle[], range: Range, now: number, spot = false) {
  const step = range.hours * 3600000;
  const candles = series.filter(row => row.timeMs + step <= now).slice(-range.count);
  if (candles.length < 2 || !candles.every((row, i) => !validateMarketCandle(row) && row.low > 0 &&
    row.timeMs % step === 0 && (i === 0 || row.timeMs > candles[i - 1]!.timeMs)) ||
    now - candles.at(-1)!.timeMs > ageLimit(step, spot) ||
    (spot && candles.some((row, i) => i > 0 && row.timeMs - candles[i - 1]!.timeMs !== step))) throw new Error('Missing closes');
  return {
    candles,
    from: new Date(candles[0]!.timeMs).toISOString(),
    to: new Date(candles.at(-1)!.timeMs + step).toISOString(),
  };
}

export function storeWindow(cache: ChartCache, key: string, window: ReturnType<typeof closedWindow>): ChartCache {
  const last = cache.get(key);
  const next = new Map(cache);
  next.delete(key);
  if (next.size >= capacity) next.delete(next.keys().next().value!);
  const markers = last?.from === window.from && last.to === window.to ? last.markers : undefined;
  next.set(key, { ...window, markers, markerRevision: markers && last?.markerRevision });
  return next;
}

export function storeMarkers(cache: ChartCache, key: string, from: string, to: string, markers: StoryMarker[], markerRevision = 0): ChartCache {
  const entry = cache.get(key);
  if (entry?.from !== from || entry.to !== to) return cache;
  return new Map(cache).set(key, { ...entry, markers, markerRevision });
}

const hourly = { ...storyRanges.find(range => range.interval === '1h')!, count: 24 };
const hour = 3_600_000;
export type Spark = { key: string; closes: number[]; expires: number };
type ReceiveSpark = (spark: Spark) => void;
type SparkJob = { symbol: string; revision: number; listeners: Set<ReceiveSpark>; controller?: AbortController };

export function sparkKey(symbol: string, revision: number, now: number) {
  const provider = symbol.startsWith('coin:') ? 'coingecko' : 'hyperliquid';
  return JSON.stringify([provider, symbol, hourly.count, hourly.interval, Math.floor(now / hour), revision]);
}

// Shared by all ranked tiles, including the two sides of a virtualized row.
// Aborting does not release a slot: a slow transport can still be in flight.
export function createSparkQueue(read: typeof import('./stories.api').fetchStoryMarketCandles) {
  let running = 0;
  const jobs = new Map<string, SparkJob>();
  let cache: ChartCache = new Map();

  function spark(key: string, candles: MarketCandle[], spot: boolean): Spark {
    return { key, closes: candles.map(c => c.close), expires: candles.at(-1)!.timeMs + ageLimit(hour, spot) };
  }

  async function run(key: string, job: SparkJob) {
    const controller = new AbortController();
    job.controller = controller;
    running++;
    try {
      const series = await read(job.symbol, { signal: controller.signal, interval: hourly.interval, count: hourly.count + 1 });
      if (jobs.get(key) !== job || sparkKey(job.symbol, job.revision, Date.now()) !== key) return;
      const spot = job.symbol.startsWith('coin:');
      const window = closedWindow(series, hourly, Date.now(), spot);
      cache = storeWindow(cache, key, window);
      const result = spark(key, window.candles, spot);
      job.listeners.forEach(receive => receive(result));
    } catch {
      // A rejected or incomplete chart never replaces the quote or metadata.
    } finally {
      if (jobs.get(key) === job) jobs.delete(key);
      running--;
      drain();
    }
  }

  function drain() {
    for (const [key, job] of jobs) {
      if (running >= 3) break;
      if (job.controller) continue;
      if (sparkKey(job.symbol, job.revision, Date.now()) !== key) jobs.delete(key);
      else void run(key, job);
    }
  }

  return (symbol: string, revision: number, receive: ReceiveSpark) => {
    const key = sparkKey(symbol, revision, Date.now());
    const spot = symbol.startsWith('coin:');
    const cached = currentChart(cache, key, Date.now(), hour, spot);
    if (cached) {
      receive(spark(key, cached.candles, spot));
      return;
    }
    let job = jobs.get(key);
    if (!job) {
      job = { symbol, revision, listeners: new Set() };
      jobs.set(key, job);
    }
    job.listeners.add(receive);
    // Let the whole viewability change settle before starting queued work.
    void Promise.resolve().then(drain);
    return () => {
      job.listeners.delete(receive);
      if (!job.listeners.size && jobs.get(key) === job) {
        jobs.delete(key);
        job.controller?.abort();
      }
    };
  };
}
