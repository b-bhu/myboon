import type { MarketCandle, StoryMarker } from '@myboon/shared/stories';
import { validateMarketCandle } from '../charts/market-chart.normalization';
import { storyRanges, type ReportChart } from './story-markers';
import * as feedTrace from './feed-trace';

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
// Only the reader owns this session. An asset switch remounts the chart but
// must not discard the last validated candles or carry over annotation state.
export type ReaderCharts = {
  windows: ChartCache;
  pending?: { id: string; controller: AbortController; result: Promise<MarketCandle[]>; users: number };
};

export function acquireCandles(session: ReaderCharts, id: string, read: (signal: AbortSignal) => Promise<MarketCandle[]>) {
  let job = session.pending;
  if (!job || job.id !== id) {
    job?.controller.abort();
    const controller = new AbortController();
    const result = read(controller.signal);
    job = { id, controller, result, users: 0 };
    session.pending = job;
    const clear = () => { if (session.pending === job) session.pending = undefined; };
    void result.then(clear, clear);
  }
  const current = job;
  current.users++;
  return {
    result: current.result,
    signal: current.controller.signal,
    release() {
      current.users--;
      // A same-commit remount can adopt an identical in-flight read.
      void Promise.resolve().then(() => {
        if (!current.users && session.pending === current) {
          session.pending = undefined;
          current.controller.abort();
        }
      });
    },
  };
}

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

export function closedSparkWindow(series: MarketCandle[], now: number, spot: boolean) {
  return closedWindow(series, hourly, now, spot);
}

export type Spark = { key: string; closes: number[]; expires: number };
type ReceiveSpark = (spark: Spark) => void;
type SparkJob = {
  symbol: string; revision: number; listeners: Map<ReceiveSpark, (() => void) | undefined>;
  controller?: AbortController;
  waiting?: boolean;
  scope?: object;
};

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
      const request = read(job.symbol, { signal: controller.signal, interval: hourly.interval, count: hourly.count + 1,
        tracePurpose: 'tileCandles', traceScope: job.scope });
      feedTrace.tileChartStarted(job, controller.signal);
      const series = await request;
      if (jobs.get(key) !== job || sparkKey(job.symbol, job.revision, Date.now()) !== key) {
        job.listeners.forEach(miss => miss?.());
        return;
      }
      const spot = job.symbol.startsWith('coin:');
      const window = closedSparkWindow(series, Date.now(), spot);
      cache = storeWindow(cache, key, window);
      const result = spark(key, window.candles, spot);
      job.listeners.forEach((_, receive) => receive(result));
    } catch {
      // A rejected or incomplete chart never replaces the quote or metadata.
      job.listeners.forEach(miss => miss?.());
    } finally {
      if (jobs.get(key) === job) jobs.delete(key);
      running--;
      drain();
    }
  }

  function drain() {
    for (const [key, job] of jobs) {
      if (job.controller) continue;
      if (running >= feedTrace.tileChartConcurrency) {
        if (!job.waiting && job.scope === feedTrace.tileChartScope()) {
          feedTrace.feedTraceDecision('tileCandles', 'queue');
          job.waiting = true;
        }
        continue;
      }
      if (sparkKey(job.symbol, job.revision, Date.now()) !== key) {
        jobs.delete(key);
        job.listeners.forEach(miss => miss?.());
      } else void run(key, job);
    }
  }

  return (symbol: string, revision: number, receive: ReceiveSpark, miss?: () => void) => {
    const key = sparkKey(symbol, revision, Date.now());
    const spot = symbol.startsWith('coin:');
    const cached = currentChart(cache, key, Date.now(), hour, spot);
    if (cached) {
      feedTrace.feedTraceDecision('tileCandles', 'cache');
      receive(spark(key, cached.candles, spot));
      return;
    }
    let job = jobs.get(key);
    if (!job) {
      job = { symbol, revision, listeners: new Map(), scope: feedTrace.tileChartScope() };
      jobs.set(key, job);
    } else if (job.scope === feedTrace.tileChartScope()) {
      feedTrace.tileChartJoin(job, job.controller?.signal);
    } else {
      // The subscription belongs to this capture, but the original read does not.
      feedTrace.feedTraceDecision('tileCandles', 'join');
    }
    job.listeners.set(receive, miss);
    // Let the whole viewability change settle before starting queued work.
    void Promise.resolve().then(drain);
    return () => {
      job.listeners.delete(receive);
      if (!job.listeners.size && jobs.get(key) === job) {
        jobs.delete(key);
        if (!job.controller && job.scope === feedTrace.tileChartScope()) feedTrace.feedTraceDecision('tileCandles', 'aborted');
        job.controller?.abort();
      }
    };
  };
}

const applicationScope = {};
const hourlyReaders = new WeakMap<object, ReturnType<typeof createSparkQueue>>();

// The promise interface shares the production scheduler and closed-window checks.
// A capture owns only its reader scope. Application caches have independent lifetimes.
export function readHourlySpark(symbol: string, signal: AbortSignal, scope = applicationScope): Promise<readonly number[]> {
  let enqueue = hourlyReaders.get(scope);
  if (!enqueue) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { fetchStoryMarketCandles } = require('./stories.api') as typeof import('./stories.api');
    enqueue = createSparkQueue(fetchStoryMarketCandles);
    hourlyReaders.set(scope, enqueue);
  }
  const subscribe = enqueue;
  return new Promise(resolve => {
    let unsubscribe: (() => void) | undefined;
    const complete = (closes: readonly number[]) => {
      signal.removeEventListener('abort', cancel);
      resolve(closes);
    };
    const cancel = () => {
      unsubscribe?.();
      complete([]);
    };
    if (signal.aborted) return complete([]);
    signal.addEventListener('abort', cancel, { once: true });
    unsubscribe = subscribe(symbol, 0, spark => complete(spark.closes), () => complete([]));
  });
}
