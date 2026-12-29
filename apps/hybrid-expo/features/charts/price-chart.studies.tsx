import { useMemo, useState } from 'react';
import Svg, { Circle, G, Line, Path, Text as Label } from 'react-native-svg';
import { tokens } from '@/theme/tokens';
import type { ChartProjection, MarketSample, MarketStudy, MarketStudyId, PriceChartProps } from './market-chart.types';
import { changedFrom, cleanStudies, compatibleStudies, computeStudy, lowerStudy, parameters,
  studyInputs, studyNames, studyPath, type StudyResult } from './market-chart.indicators';

const c = tokens.colors;
// Provisional semantic roles pending design approval of the study palette.
const ink = {
  volume: c.viridian, sma: c.accent, ema: c.bone, bollinger: c.textDim, vwap: c.viridian,
  supertrend: c.vermillion, rsi: c.bone, macd: c.viridian, stochRsi: c.accent, atr: c.vermillion,
};
const patterns: Partial<Record<MarketStudyId, string>> = {
  ema: '6 2', bollinger: '3 3', vwap: '8 3 2 3', supertrend: '10 2', macd: '5 2', atr: '4 2',
};
const empty: readonly MarketSample[] = [];
type Revision = {
  input: ReturnType<typeof studyInputs>; scope: string; key: string; results: StudyResult[];
};

// Keep one immutable revision per market instance. A new parameter set only
// invalidates that study. Replacing the interval discards every checkpoint.
function useResults(input: Revision['input'], scope: string, configs: { id: MarketStudyId; p: Record<string, number> }[]) {
  const key = JSON.stringify(configs);
  const [last, remember] = useState<Revision>();
  if (last && last.input === input && last.scope === scope && last.key === key) return last.results;
  const previous = last?.scope === scope ? last : undefined;
  const start = previous ? previous.input === input ? input.rows.length : changedFrom(previous.input, input) : 0;
  const results = configs.map(({ id, p }) => {
    const old = previous?.results.find(r => r.id === id && JSON.stringify(r.parameters) === JSON.stringify(p));
    if (old && start === input.rows.length && start === old.times.length) return old;
    return computeStudy(input, id, p, old, old ? start : 0);
  });
  remember({ key, scope, input, results });
  return results;
}

export function useStudies(props: PriceChartProps, samples: readonly MarketSample[]) {
  const { allowedStudyIds, activeIntervalId, seriesKey } = props;
  const enabled = allowedStudyIds !== undefined;
  const duration = props.intervals?.find(i => i.id === activeIntervalId && Number.isFinite(i.durationMs) && i.durationMs > 0)?.durationMs;
  const rows = allowedStudyIds?.length ? samples : empty;
  const input = useMemo(() => studyInputs(rows, duration), [rows, duration]);
  const volume = useMemo(() => input.volumes.some(v => v !== undefined), [input]);
  const ids = compatibleStudies(props.series.kind === 'points', volume, allowedStudyIds)
    .filter(id => id !== 'volume' || props.layers?.volume !== false);
  const [local, setLocal] = useState<readonly MarketStudy[]>();
  const [seeded, setSeeded] = useState(false);
  const records = cleanStudies(props.studies ?? local ?? []);
  if (!props.studies && !seeded && ids.includes('volume')) {
    if (!records.some(s => s.id === 'volume')) records.push({ id: 'volume', parameters: {} });
    setLocal(records);
    setSeeded(true);
  }
  const change = props.studies !== undefined ? props.onStudiesChange : (next: readonly MarketStudy[]) => {
    setLocal(next);
    props.onStudiesChange?.(next);
  };
  const lower = records.find(s => lowerStudy(s.id) && ids.some(id => s.id === id))?.id;
  const configs = ids.map(id => ({
    id, p: parameters(id, { ...records.find(s => s.id === id)?.parameters, ...props.studyParameters?.[id] }),
  }));
  const results = useResults(input, JSON.stringify([seriesKey, activeIntervalId, props.series.kind]), configs);
  const choices = results.map(result => {
    const { id } = result;
    const selected = lowerStudy(id) ? lower === id : records.some(s => s.id === id);
    function toggle() {
      // Availability controls visibility. An explicit choice replaces the
      // entire lower slot, including temporarily hidden built-in studies.
      const next = records.filter(s => lowerStudy(id) ? !lowerStudy(s.id) : s.id !== id);
      if (!selected) next.push({ id, parameters: result.parameters });
      change?.(next);
    }
    const detail = Object.values(result.parameters).join(' · ') || (id === 'volume' ? 'Trade volume' : 'Daily UTC');
    return { result, selected, detail, label: studyNames[id], color: ink[id], press: change ? toggle : undefined };
  });
  const active = choices.filter(t => t.selected).map(t => t.result);
  return {
    choices, active, lower: active.find(r => lowerStudy(r.id)),
    volumes: active.find(r => r.id === 'volume')?.traces[0],
    volume: enabled ? active.some(r => r.id === 'volume') : props.layers?.volume !== false,
    records: enabled ? records : props.studies,
    change: enabled ? change : props.onStudiesChange,
  };
}
export type Studies = ReturnType<typeof useStudies>;

function traces(result: StudyResult, start: number, end: number, x: (index: number) => number,
  top: number, bottom: number, price?: ChartProjection['yForValue'], preview = false) {
  const { id } = result;
  const bounded = id === 'rsi' || id === 'stochRsi';
  let min = bounded || id === 'volume' || id === 'macd' || id === 'atr' ? 0 : Infinity;
  let max = bounded ? 100 : min === 0 ? 0 : -Infinity;
  if (!bounded && !price) {
    for (const trace of result.traces) {
      for (let i = start; i <= end; i++) {
        const v = trace[i];
        if (v !== undefined) { min = Math.min(min, v); max = Math.max(max, v); }
      }
    }
  }
  const y = price ?? ((v: number) => max > min ? bottom - (v - min) / (max - min) * (bottom - top) : (top + bottom) / 2);
  return <>
    {!preview && !price && (bounded ? [30, 70] : [0]).map(v => <Line key={v} x1={0} x2="100%" y1={y(v)} y2={y(v)}
      stroke={c.textDim} strokeDasharray="3 4" opacity={0.085} />)}
    {result.traces.map((trace, j) => {
      const bars = id === 'volume' || (id === 'macd' && j === 2);
      const secondary = j > 0 && (id === 'macd' || id === 'stochRsi');
      const path = studyPath(trace, start, end, x, y, bars ? y(0) : undefined);
      if (!path) return null;
      const color = secondary ? c.accent : ink[id];
      // A single defined reading between gaps has no line segment to stroke.
      const isolated = [];
      if (!bars) {
        for (let i = start; i <= end; i++) {
          const value = trace[i];
          if (value !== undefined && trace[i - 1] === undefined && trace[i + 1] === undefined)
            isolated.push(<Circle key={i} cx={x(i)} cy={y(value)} r={2} fill={color} />);
        }
      }
      return <G key={j}>
        <Path testID={(preview ? 'preview-' : 'study-') + id + '-' + j} d={path}
          stroke={color} strokeWidth={bars ? 2 : 1.6} fill="none"
          strokeDasharray={bars ? undefined : secondary ? '2 3' : patterns[id]} />
        {isolated}
      </G>;
    })}
  </>;
}
export function StudyPreview({ result }: { result: StudyResult }) {
  const end = result.times.length - 1, start = Math.max(0, end - 31);
  return <Svg style={{ backgroundColor: c.ground }} height={26} width="100%" viewBox="0 0 98 28">
      {traces(result, start, end, i => 2 + (i - start) * 3, 2, 26, undefined, true)}
    </Svg>;
}

export function StudyLayer({ results, plot, lower, clip, inspection, format }: {
  results: StudyResult[]; plot: ChartProjection; lower: boolean; clip: string;
  inspection: MarketSample | null; format: (value: number) => string;
}) {
  const g = plot.geometry;
  const start = Math.max(0, g.visibleStartIndex - 1);
  const top = g.volumeBottom, bottom = plot.axisTop;
  return <G clipPath={'url(#' + clip + ')'}>
    {lower && <Line x1={0} x2={g.plotRight} y1={top + 1} y2={top + 1} stroke={c.borderMuted} />}
    {results.filter(r => lowerStudy(r.id) === lower && r.id !== 'volume').map(r => {
      const end = Math.min(r.times.length - 1, g.visibleEndIndex + 1);
      const index = inspection ? plot.nearest(plot.xForTime(inspection.timeMs)) : g.visibleEndIndex;
      const reading = r.traces[0][index];
      const text = studyNames[r.id] + (reading === undefined ? '' : ' ' +
        (r.id === 'rsi' || r.id === 'stochRsi' ? reading.toFixed(1) : format(reading)));
      return <G key={r.id} testID={'layer-' + r.id}>
        {traces(r, start, end, i => plot.xForTime(r.times[i]), top + 16, bottom - 4, lower ? undefined : plot.yForValue)}
        {lower && <Label x={g.plotLeft + 2} y={top + 14} fill={c.bone} fontSize={12}>{text}</Label>}
      </G>;
    })}
  </G>;
}
