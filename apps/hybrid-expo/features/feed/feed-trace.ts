import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import { registerRequestObserver } from '@/lib/api';
import type { StorySummary } from './feed.types';

type Route = 'stories' | 'detail' | 'calendar' | 'activity';
export type FeedPurpose = 'stories' | 'catalog' | 'tileCandles' | 'detail' | 'item' | 'price' | 'markers' | 'detailChart' | 'month' | 'edge' | 'heatmap' | 'timeline' | 'indicators' | 'report';
type Outcome = 'success' | 'empty' | 'rejected' | 'invalid' | 'timedOut' | 'aborted' | 'unfinished';
type Cohort = 'rankedEdition' | 'rankedWithoutEdition' | 'legacy';
type Mark = 'enter' | 'exit' | 'background' | 'resume' | 'usableCommit' | 'empty' | 'retry';
type Read = {
  attempt: number; route: Route; purpose: FeedPurpose; start: number;
  response?: number; parsed?: number; end: number; elapsed: number;
  outcome: Outcome; cohort?: Cohort;
};
type Summary = {
  journey: string; requests: number; peak: number; reads: Read[];
  marks: { route: Route; kind: Mark; at: number }[];
  decisions: { purpose: FeedPurpose; kind: 'queue' | 'join' | 'cache' | 'aborted'; at: number; attempt?: number }[];
};
type Visit = {
  route: Route; selected: boolean; foreground: boolean; loading: boolean; failed: boolean; empty: boolean;
  tappableTiles?: number; readableReports?: number; gridReady?: boolean; usefulSections?: number;
  visitKey?: object;
};
type Options = {
  mode?: 'development' | 'benchmark'; enabled?: boolean; now: () => number;
  sink: (summary: Summary) => void; limit?: number;
};
type Session = {
  summary: Summary; limit: number; running: number; last: number;
  clock?: () => number; sink?: Options['sink']; open: Set<FeedRead>;
  unregister?: () => void;
  tileAttempts: WeakMap<AbortSignal, number>;
  pendingJoins: WeakMap<object, Summary['decisions']>;
  tileScope?: object;
};
export type FeedRead = {
  attempt: number;
  response(): void;
  parsed(): void;
  finish(outcome: Outcome, cohort?: Cohort): void;
};

const routes: Record<FeedPurpose, Route> = {
  stories: 'stories', catalog: 'stories', tileCandles: 'stories',
  detail: 'detail', item: 'detail', price: 'detail', markers: 'detail', detailChart: 'detail',
  month: 'calendar', edge: 'calendar', heatmap: 'activity', timeline: 'activity',
  indicators: 'activity', report: 'activity',
};
let current: Session | undefined;
let sequence = 0;

function time(session: Session) {
  try {
    const value = session.clock?.();
    if (typeof value === 'number' && Number.isFinite(value)) session.last = Math.max(session.last, value);
  } catch { /* A diagnostic clock cannot interrupt a read. */ }
  return session.last;
}

function retained(session: Session) {
  const { reads, marks, decisions } = session.summary;
  return reads.length + marks.length + decisions.length;
}

function close(session: Session) {
  if (current !== session) return;
  session.unregister?.();
  session.unregister = undefined;
  for (const read of session.open) read.finish('unfinished');
  current = undefined;
  const sink = session.sink;
  const summary = session.summary;
  session.clock = undefined;
  session.sink = undefined;
  session.open.clear();
  session.tileAttempts = new WeakMap();
  session.pendingJoins = new WeakMap();
  session.tileScope = undefined;
  session.summary = { journey: '', requests: 0, peak: 0, reads: [], marks: [], decisions: [] };
  try { sink?.(summary); } catch { /* Local diagnostics are best effort. */ }
}

function traceBuildEnabled() {
  if (process.env.EXPO_PUBLIC_FEED_BENCHMARK === '1') return true;
  if (typeof __DEV__ !== 'undefined') return __DEV__ === true;
  return typeof process !== 'undefined' && !!process.versions?.node && process.env.NODE_ENV !== 'production';
}

export function beginFeedTrace(options: Options) {
  if (!traceBuildEnabled() || options.enabled !== true || (options.mode !== 'development' && options.mode !== 'benchmark')) {
    return { end() {}, retained: () => 0 };
  }
  if (current) close(current);
  const session: Session = {
    summary: { journey: 'feed-' + ++sequence, requests: 0, peak: 0, reads: [], marks: [], decisions: [] },
    limit: Number.isFinite(options.limit) ? Math.max(1, Math.min(1024, Math.floor(options.limit!))) : 128,
    running: 0, last: 0, clock: options.now, sink: options.sink, open: new Set(), tileAttempts: new WeakMap(),
    pendingJoins: new WeakMap(), tileScope: {},
  };
  current = session;
  session.unregister = registerRequestObserver({
    claim: claimFeedRead,
    catalog: () => startFeedRead('catalog'),
  });
  return { end: () => close(session), retained: () => retained(session) };
}

export function startFeedRead(purpose: FeedPurpose, signal?: AbortSignal | null): FeedRead | undefined {
  const session = current;
  if (!session || !Object.hasOwn(routes, purpose)) return;
  const summary = session.summary;
  if (signal?.aborted) {
    feedTraceDecision(purpose, 'aborted');
    return;
  }
  const attempt = ++summary.requests;
  if (purpose === 'tileCandles' && signal) session.tileAttempts.set(signal, attempt);
  summary.peak = Math.max(summary.peak, ++session.running);
  const start = time(session);
  const record: Read | undefined = retained(session) < session.limit
    ? { attempt, route: routes[purpose], purpose, start, end: start, elapsed: 0, outcome: 'unfinished' }
    : undefined;
  if (record) summary.reads.push(record);
  let done = false;
  const abort = () => handle.finish('aborted');
  const handle: FeedRead = {
    attempt,
    response() {
      if (!done && current === session && record && record.response === undefined) record.response = time(session);
    },
    parsed() {
      if (!done && current === session && record && record.response !== undefined && record.parsed === undefined) record.parsed = time(session);
    },
    finish(outcome, cohort) {
      if (done || current !== session) return;
      done = true;
      signal?.removeEventListener('abort', abort);
      session.open.delete(handle);
      session.running--;
      if (!record) return;
      record.end = time(session);
      record.elapsed = record.end - start;
      record.outcome = outcome;
      if (cohort) record.cohort = cohort;
    },
  };
  // Overflow reads still occupy a network slot until their terminal outcome.
  // Retain their handles only while needed to detach a cancellation listener.
  if (record || signal) session.open.add(handle);
  signal?.addEventListener('abort', abort, { once: true });
  return handle;
}

export function feedTraceDecision(purpose: FeedPurpose, kind: 'queue' | 'join' | 'cache' | 'aborted', attempt?: number) {
  const session = current;
  if (!session || retained(session) >= session.limit || !Object.hasOwn(routes, purpose)) return;
  if (kind !== 'queue' && kind !== 'join' && kind !== 'cache' && kind !== 'aborted') return;
  session.summary.decisions.push({ purpose, kind, at: time(session),
    ...(Number.isSafeInteger(attempt) ? { attempt } : {}) });
}

export const tileChartConcurrency = 3;

export function tileChartScope() {
  return current?.tileScope;
}

export function tileChartJoin(job: object, signal?: AbortSignal) {
  const session = current;
  if (!session || retained(session) >= session.limit) return;
  const attempt = signal && session.tileAttempts.get(signal);
  const decision: Summary['decisions'][number] = { purpose: 'tileCandles', kind: 'join', at: time(session) };
  session.summary.decisions.push(decision);
  if (attempt !== undefined) decision.attempt = attempt;
  else if (!signal) {
    const pending = session.pendingJoins.get(job) ?? [];
    pending.push(decision);
    session.pendingJoins.set(job, pending);
  }
}

export function tileChartStarted(job: object, signal: AbortSignal) {
  const session = current;
  const attempt = session?.tileAttempts.get(signal);
  if (!session || attempt === undefined) return;
  const pending = session.pendingJoins.get(job);
  if (!pending) return;
  for (const decision of pending) decision.attempt = attempt;
  session.pendingJoins.delete(job);
}

export function readTileChart(story: StorySummary, signal: AbortSignal): Promise<readonly number[]> {
  if (signal.aborted) {
    feedTraceDecision('tileCandles', 'aborted');
    return Promise.resolve([]);
  }
  // Load the chart dependencies only when a consumer requests a spark.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { mosaicPages, pageSparkSymbols, shownMarket } = require('./feed-mosaic') as typeof import('./feed-mosaic');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { dropStaleMarketPrices } = require('./feed-section-cache') as typeof import('./feed-section-cache');
  const now = Date.now();
  const eligible = dropStaleMarketPrices([story], now);
  const market = eligible[0] && shownMarket(eligible[0]);
  if (!market || !(market.price! > 0) || !market.asOf || !(Date.parse(market.asOf) <= now)
    || !pageSparkSymbols(mosaicPages(eligible, true), 0).includes(market.symbol)) return Promise.resolve([]);
  const primary = story.currentAssets?.find(link => link.role === 'primary');
  if (story.currentAssets && (!primary?.instrument || (primary.instrument.provider === 'coingecko'
    ? 'coin:' + primary.instrument.instrumentId : primary.instrument.instrumentId) !== market.symbol)) return Promise.resolve([]);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { readHourlySpark } = require('./story-chart-cache') as typeof import('./story-chart-cache');
  return readHourlySpark(market.symbol, signal, tileChartScope());
}

export type TraceAPI = {
  beginFeedTrace: typeof beginFeedTrace;
  useFeedTraceVisit: typeof useFeedTraceVisit;
  readTileChart: typeof readTileChart;
  tileChartConcurrency: typeof tileChartConcurrency;
};

export type ActivitySectionStatus = 'useful' | 'empty' | 'failed' | 'loading';
export const ActivityTraceContext = createContext<((status: ActivitySectionStatus, delta: number) => void) | null>(null);

export function useActivityTraceStatus(status: ActivitySectionStatus | undefined) {
  const record = useContext(ActivityTraceContext);
  useLayoutEffect(() => {
    if (!record || !status) return;
    record(status, 1);
    return () => record(status, -1);
  }, [record, status]);
}

type SecondaryPurpose = 'month' | 'edge' | 'heatmap' | 'timeline' | 'indicators' | 'report';
type Boundary = { purpose: SecondaryPurpose; read?: FeedRead; claimed: boolean };
let boundary: Boundary | undefined;

export function feedTraceEnabled() {
  return current !== undefined;
}

// The transport claims the caller's tag once, during synchronous invocation.
// The client owns validation and completes its own handle after parsing.
export function claimFeedRead(signal?: AbortSignal | null) {
  if (!boundary || boundary.claimed) return;
  boundary.claimed = true;
  boundary.read = startFeedRead(boundary.purpose, signal);
  return boundary.read;
}

export function withSecondaryRead<T>(purpose: SecondaryPurpose, invoke: () => Promise<T>,
  outcome: (result: T) => 'success' | 'empty' | 'invalid' | 'rejected'): Promise<T> {
  if (!current) return invoke();
  const previous = boundary;
  const pending: Boundary = { purpose, claimed: false };
  boundary = pending;
  let request: Promise<T>;
  try {
    request = invoke();
  } catch (error) {
    pending.read?.finish('rejected');
    throw error;
  } finally {
    boundary = previous;
  }
  const read = pending.read;
  if (!read) return request;
  return request.then(result => {
    read.parsed();
    try { read.finish(outcome(result)); } catch { read.finish('invalid'); }
    return result;
  }, error => {
    read.finish('invalid');
    throw error;
  });
}

export function withCalendarRead<T extends { status: string; events?: readonly unknown[] }>(
  purpose: 'month' | 'edge', invoke: () => Promise<T>,
): Promise<T> {
  return withSecondaryRead(purpose, invoke, result => {
    if (result.status === 'unavailable') return 'rejected';
    if (!Array.isArray(result.events)) return 'invalid';
    return result.events.length ? 'success' : 'empty';
  });
}

function mark(session: Session, route: Route, kind: Mark) {
  if (current !== session || retained(session) >= session.limit) return;
  session.summary.marks.push({ route, kind, at: time(session) });
}

type Mounted = { session: Session; route: Route; visitKey?: object; foreground: boolean; usable: boolean; state?: Mark; emptyDay?: boolean };

export function useFeedTraceVisit(input: Visit) {
  const mounted = useRef<Mounted | null>(null);
  useLayoutEffect(() => {
    const session = current;
    let visit = mounted.current;
    if (visit && (!input.selected || visit.session !== session || visit.route !== input.route || visit.visitKey !== input.visitKey)) {
      mark(visit.session, visit.route, 'exit');
      mounted.current = visit = null;
    }
    if (!session || !input.selected || !['stories', 'detail', 'calendar', 'activity'].includes(input.route)) return;
    if (!visit) {
      if (!input.foreground) return;
      mounted.current = visit = { session, route: input.route, visitKey: input.visitKey, foreground: true, usable: false };
      mark(session, input.route, 'enter');
    }
    if (visit.foreground !== input.foreground) {
      visit.foreground = input.foreground;
      mark(session, input.route, input.foreground ? 'resume' : 'background');
    }
    if (!input.foreground) return;
    if (input.route === 'calendar' && input.gridReady) {
      if (input.empty && !visit.emptyDay) mark(session, input.route, 'empty');
      visit.emptyDay = input.empty;
    }
    if (visit.usable) return;
    const usable = input.route === 'stories' ? (input.tappableTiles ?? 0) > 0
      : input.route === 'detail' ? (input.readableReports ?? 0) > 0
      : input.route === 'calendar' ? input.gridReady === true : (input.usefulSections ?? 0) > 0;
    const state = usable ? 'usableCommit' : input.loading ? undefined : input.failed ? 'retry' : input.empty ? 'empty' : undefined;
    if (state && state !== visit.state) mark(session, input.route, state);
    visit.state = state;
    visit.usable = usable;
  });
  useLayoutEffect(() => () => {
    const visit = mounted.current;
    if (visit) mark(visit.session, visit.route, 'exit');
    mounted.current = null;
  }, []);
}
