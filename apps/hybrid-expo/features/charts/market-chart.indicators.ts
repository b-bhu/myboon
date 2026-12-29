import { computeRsiValues, RSI_PERIOD } from './market-chart.rsi';
import type { MarketSample, MarketStudy, MarketStudyId, MarketStudyParameters } from './market-chart.types';

export const studyNames: Record<MarketStudyId, string> = {
  volume: 'Volume', sma: 'SMA', ema: 'EMA', bollinger: 'Bollinger', vwap: 'VWAP',
  supertrend: 'Supertrend', rsi: 'RSI', macd: 'MACD', stochRsi: 'Stoch RSI', atr: 'ATR',
};
const defaults = {
  volume: {}, sma: { period: 20 }, ema: { period: 12 }, bollinger: { period: 20, multiplier: 2 },
  vwap: {}, supertrend: { period: 10, multiplier: 3 }, rsi: { period: RSI_PERIOD },
  macd: { fast: 12, slow: 26, signal: 9 }, stochRsi: { period: RSI_PERIOD, window: 14, k: 3, d: 3 },
  atr: { period: 14 },
};
export const lowerStudy = (id: string) => ['rsi', 'macd', 'stochRsi', 'atr'].includes(id);
export function compatibleStudies(points: boolean, volume: boolean, allowed?: readonly MarketStudyId[]) {
  return (Object.keys(studyNames) as MarketStudyId[]).filter(id => allowed?.includes(id) &&
    (!(id === 'volume' || id === 'vwap') || (!points && volume)) &&
    (!points || (id !== 'atr' && id !== 'supertrend')));
}
export function cleanStudies(records: readonly MarketStudy[]) {
  const seen = new Set<string>();
  return records.filter(s => {
    if (typeof s?.id !== 'string' || !s.id.trim() || seen.has(s.id) ||
      !s.parameters || typeof s.parameters !== 'object' || Array.isArray(s.parameters)) return false;
    seen.add(s.id);
    return true;
  });
}
export function parameters(id: MarketStudyId, overrides?: MarketStudy['parameters'] | MarketStudyParameters) {
  const effective: Record<string, number> = {};
  for (const [key, fallback] of Object.entries(defaults[id])) {
    const n = overrides?.[key as keyof MarketStudyParameters];
    effective[key] = typeof n === 'number' && n > 0 &&
      (key === 'multiplier' ? Number.isFinite(n) : Number.isSafeInteger(n)) ? n : fallback;
  }
  return effective;
}
type Trace = (number | undefined)[];
export interface StudyResult {
  id: MarketStudyId;
  parameters: Record<string, number>;
  times: readonly number[];
  traces: Trace[];
  state: Record<string, Trace>;
  first: number;
}
export function studyInputs(rows: readonly MarketSample[], duration?: number) {
  const times = rows.map(r => r.timeMs);
  const close = rows.map(r => 'value' in r ? r.value : r.close);
  const volumes = rows.map(r => 'volume' in r ? r.volume ?? undefined : undefined);
  // A correction at an identical timestamp was already resolved by normalization.
  // Aggregate distinct reports within a real interval at its last observation.
  if (duration && duration > 0) {
    for (let i = 1; i < rows.length; i++) {
      if (Math.floor(times[i] / duration) !== Math.floor(times[i - 1] / duration)) continue;
      const previous = volumes[i - 1];
      if (previous !== undefined) volumes[i] = previous + (volumes[i] ?? 0);
      volumes[i - 1] = undefined;
    }
  }
  return { rows, times, close, volumes, duration };
}
type Inputs = ReturnType<typeof studyInputs>;
export function changedFrom(a: Inputs, b: Inputs) {
  if (a.duration !== b.duration) return 0;
  let i = 0;
  for (; i < Math.min(a.rows.length, b.rows.length); i++) {
    const x = a.rows[i], y = b.rows[i];
    if (x.timeMs !== y.timeMs || a.close[i] !== b.close[i] || a.volumes[i] !== b.volumes[i] ||
      ('value' in x ? !('value' in y) : 'value' in y || x.high !== y.high || x.low !== y.low || x.volume !== y.volume)) break;
  }
  return i;
}

export function computeStudy(input: Inputs, id: MarketStudyId, overrides?: MarketStudyParameters,
  previous?: StudyResult, start = 0): StudyResult {
  const { rows, times, close, volumes, duration } = input;
  const p = parameters(id, overrides);
  if (!previous || previous.id !== id || JSON.stringify(previous.parameters) !== JSON.stringify(p)) start = 0;
  const state: Record<string, Trace> = {};
  const traces: Trace[] = [];
  const n = rows.length;
  function buffer(key: string) {
    const out = previous?.state[key]?.slice(0, start) ?? [];
    state[key] = out;
    return out;
  }
  function series(key: string, value: (i: number, prev: number | undefined) => number | undefined) {
    const out = buffer(key);
    for (let i = start; i < n; i++) {
      const v = value(i, out[i - 1]);
      out.push(Number.isFinite(v) ? v : undefined);
    }
    return out;
  }
  function windowAt(values: Trace, i: number, period: number) {
    if (i + 1 < period) return;
    const window = values.slice(i + 1 - period, i + 1);
    if (window.every((v): v is number => v !== undefined)) return window;
  }
  function average(key: string, values: Trace, period: number, factor?: number) {
    return series(key, (i, prev) => {
      const v = values[i];
      if (v === undefined) return;
      if (factor && prev !== undefined) return prev + (v - prev) * factor;
      const window = windowAt(values, i, period);
      if (window) return window.reduce((sum, x) => sum + x, 0) / period;
    });
  }
  const ema = (key: string, values: Trace, period: number) => average(key, values, period, 2 / (period + 1));
  if (id === 'volume') traces.push(series('volume', i => volumes[i]));
  if (id === 'sma' || id === 'bollinger') {
    const mean = average('mean', close, p.period);
    traces.push(mean);
    if (id === 'bollinger') {
      const width = series('width', i => {
        const window = windowAt(close, i, p.period);
        if (window) return p.multiplier * Math.sqrt(window.reduce((sum, v) => sum + (v - mean[i]!) ** 2, 0) / p.period);
      });
      for (const sign of [1, -1]) traces.push(series('band' + sign, i =>
        width[i] === undefined ? undefined : mean[i]! + sign * width[i]!));
    }
  }
  if (id === 'ema') traces.push(ema('ema', close, p.period));
  if (id === 'macd') {
    const fast = ema('fast', close, p.fast), slow = ema('slow', close, p.slow);
    const line = series('line', i => fast[i] === undefined || slow[i] === undefined ? undefined : fast[i]! - slow[i]!);
    const signal = ema('signal', line, p.signal);
    traces.push(line, signal, series('histogram', i => signal[i] === undefined ? undefined : line[i]! - signal[i]!));
  }
  if (id === 'rsi' || id === 'stochRsi') {
    const values = computeRsiValues(close, p.period, { start, previous: previous?.state.rsi,
      gains: buffer('gains'), losses: buffer('losses') });
    const rsi = series('rsi', i => values[i] ?? undefined);
    if (id === 'rsi') traces.push(rsi);
    else {
      const stoch = series('stoch', i => {
        const window = windowAt(rsi, i, p.window);
        if (!window) return;
        let lo = Infinity, hi = -Infinity;
        for (const x of window) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
        if (hi > lo) return 100 * (rsi[i]! - lo) / (hi - lo);
      });
      const k = average('k', stoch, p.k);
      traces.push(k, average('d', k, p.d));
    }
  }
  if (id === 'atr' || id === 'supertrend') {
    const ranges = series('ranges', i => {
      const r = rows[i];
      if ('value' in r) return;
      return i === 0 ? r.high - r.low :
        Math.max(r.high - r.low, Math.abs(r.high - close[i - 1]), Math.abs(r.low - close[i - 1]));
    });
    const atr = average('atr', ranges, p.period, 1 / p.period);
    if (id === 'atr') traces.push(atr);
    else {
      const band = (sign: number) => series('band' + sign, (i, prev) => {
        const r = rows[i];
        if ('value' in r || atr[i] === undefined) return;
        const candidate = (r.high + r.low) / 2 + sign * p.multiplier * atr[i]!;
        return prev === undefined || sign * (close[i - 1] - prev) > 0 || sign * (candidate - prev) < 0 ? candidate : prev;
      });
      const upper = band(1), lower = band(-1);
      const side = series('side', (i, prev) => {
        if (upper[i] === undefined) return;
        if (prev === undefined) return 1;
        return prev === 1 ? (close[i] > upper[i]! ? -1 : 1) : (close[i] < lower[i]! ? 1 : -1);
      });
      traces.push(series('trend', i => side[i] === 1 ? upper[i] : lower[i]));
    }
  }
  if (id === 'vwap') {
    const weights = buffer('weights'), totals = buffer('totals');
    const dayMs = 86400000;
    const day = (i: number) => Math.floor(times[i] / dayMs);
    traces.push(series('vwap', i => {
      const row = rows[i];
      const reset = !i || day(i) !== day(i - 1);
      // A known day boundary starts a new sequence at midnight. Only the
      // first observation in supplied history has no known predecessor.
      const gap = duration && i > 0 && (reset
        ? times[i] >= day(i) * dayMs + duration
        : Math.floor(times[i] / duration) > Math.floor(times[i - 1] / duration) + 1);
      if ('value' in row || row.volume == null || gap || (!reset && weights[i - 1] === undefined)) {
        weights[i] = totals[i] = undefined;
        return;
      }
      weights[i] = (reset ? 0 : weights[i - 1]!) + row.volume;
      totals[i] = (reset ? 0 : totals[i - 1]!) + (row.high + row.low + row.close) / 3 * row.volume;
      return weights[i] ? totals[i]! / weights[i]! : undefined;
    }));
  }
  const first = traces.reduce((min, trace) => {
    const i = trace.findIndex(v => v !== undefined);
    return i < 0 ? min : Math.min(min, i);
  }, Infinity);
  return { id, parameters: p, times, traces, state, first };
}

export function studyPath(trace: Trace, start: number, end: number, x: (i: number) => number,
  y: (v: number) => number, baseline?: number) {
  let path = '', pen = false;
  for (let i = start; i <= end; i++) {
    const v = trace[i];
    if (v === undefined) { pen = false; continue; }
    path += baseline !== undefined ? 'M' + x(i) + ',' + baseline + 'V' + y(v)
      : (pen ? 'L' : 'M') + x(i) + ',' + y(v);
    pen = true;
  }
  return path;
}
