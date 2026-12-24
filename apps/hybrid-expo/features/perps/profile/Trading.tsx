import { useCallback, useMemo } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { Periods, Trace } from '@/features/wallet/components/WalletChart';
import { useTimeScrubber } from '@/components/ui/useTimeScrubber';
import type { Performance, Range } from './contract';
import { performanceRead, useRead } from './reads';
import { Action, Note, s, tone, usd, usePalette, utc, mask } from './ui';

// Reserve whole lines for the widest observation. Break only between
// thousands groups so the sign and currency stay with the leading digits.
function moneyLines(text: string, capacity: number) {
  const result = [''];
  for (const group of text.match(/[^,]+,?/g) ?? [text]) {
    const i = result.length - 1;
    if (result[i] && result[i].length + group.length > capacity) result.push(group);
    else result[i] += group;
  }
  return result;
}
function Chart({ data, height }: { data: Performance; height: number }) {
  const c = usePalette(),
    { coverage, summary, points, asOf, effective } = data;
  const { times, plot } = useMemo(() => {
    // Coverage identifies a gap but does not locate it. Show observations alone
    // when connecting any adjacent samples could draw through a missing interval.
    const isolated = coverage.reasons.some((r) => /gap|overlap|conflicting_bucket/.test(r));
    return {
      times: points.map((p) => p.timestamp),
      plot: points.flatMap((p, i) => [
        ...(isolated && i ? [{ time: (points[i - 1].timestamp + p.timestamp) / 2, value: null }] : []),
        { time: p.timestamp, value: Number(p.pnlUsd) },
      ]),
    };
  }, [points, coverage]);
  const scrub = useTimeScrubber({
    times,
    bounds: { start: times[0], end: times[times.length - 1] },
    width: 0,
  });
  const { width, fontScale } = useWindowDimensions();
  const longest = useMemo(
    () => points.reduce((n, p) => Math.max(n, usd(p.pnlUsd, true).length), 0),
    [points],
  );
  const stacked = fontScale * (longest * 10 + 180) > width - 32;
  const selected = points.find((p) => p.timestamp === scrub.selectedTime);
  const point = selected ?? summary;
  const partial = coverage.status === 'partial';
  const value = point?.pnlUsd ?? null;
  const capacity = Math.max(1, Math.floor((width - 36) / (fontScale * 10.5)));
  const lineCount = useMemo(
    () =>
      [...points, summary].reduce(
        (n, p) => Math.max(n, moneyLines(usd(p?.pnlUsd ?? null, true), capacity).length),
        1,
      ),
    [points, summary, capacity],
  );
  const formatted = usd(value, true);
  const lines = moneyLines(formatted, capacity);
  const start = utc(effective.start),
    end = utc(effective.end);
  const span =
    start.slice(0, 10) === end.slice(0, 10)
      ? start.slice(0, 16) + ' – ' + end.slice(11)
      : start + ' → ' + end;
  const empty =
    coverage.status === 'empty'
      ? 'No trading activity'
      : coverage.reasons.includes('no_closed_observations')
        ? 'No closed observations yet'
        : coverage.reasons.includes('no_observations')
          ? 'Observations unavailable'
          : 'No measurable interval';
  return (
    <View style={{ gap: 5 }}>
      <View style={stacked ? { gap: 3 } : s.row}>
        <View accessible accessibilityLiveRegion="polite" accessibilityLabel={formatted}>
          {Array.from({ length: lineCount }, (_, i) => (
            <Text key={i} numberOfLines={1} adjustsFontSizeToFit style={[s.bold, { color: tone(c, value) }]}>
              {lines[i] ?? ' '}
            </Text>
          ))}
        </View>
        <Note>
          {data.period} P&L · All portfolios{partial ? ' · Subtotal' : ''}
        </Note>
      </View>
      {summary && times.length > 1 ? (
        <View style={{ height }}>
          <Trace
            elapsed
            reduced
            {...scrub}
            data={plot}
            label="Trading P&L in USD"
            spokenValue={usd(value, true) + ' at ' + utc(point?.timestamp ?? asOf)}
            trend={tone(c, summary.pnlUsd)}
          />
        </View>
      ) : (
        <Note>{empty}</Note>
      )}
      {selected ? (
        <Note>{utc(selected.timestamp)}</Note>
      ) : (
        effective.start != null && (
          <Note>
            {span}
            {asOf === effective.end ? ' (as of)' : ' · As of ' + utc(asOf)}
          </Note>
        )
      )}
      {partial && (
        <Note>
          Partial ·{' '}
          {[
            ...coverage.reasons.map((r) =>
              r === 'bucket_gap_or_overlap' ? 'Missing or overlapping intervals' : r,
            ),
            ...(data.baseline === 'first_available' ? ['First available baseline'] : []),
            ...(point?.verifiedAdditionalFlightCostUsd === null ? ['Flight fees unverified'] : []),
            ...coverage.flight.reasons.map((r) =>
              r === 'portfolio_0_only' ? 'Flight fees cover portfolio 0 only' : 'Flight fees · ' + r,
            ),
          ]
            .join(' · ')
            .replaceAll('_', ' ')}
        </Note>
      )}
    </View>
  );
}
type Props = {
  owner: string;
  enabled: boolean;
  epoch: number;
  period: Range;
  choose: (v: Range) => void;
  hidden: boolean;
};
export function Trading({ owner, enabled, epoch, period, choose, hidden }: Props) {
  const c = usePalette(),
    height = useWindowDimensions().width < 360 ? 88 : 110;
  const load = useCallback((signal: AbortSignal) => performanceRead(owner, period, signal), [owner, period]);
  const { value, loading, failed, retry } = useRead(enabled, epoch, load);
  return (
    <View style={{ gap: 2 }}>
      {hidden ? (
        <View style={{ height: height + 22 }}>
          <Note>
            {mask} {period} P&L
          </Note>
        </View>
      ) : failed ? (
        <Action label="P&L unavailable · Retry" onPress={retry} />
      ) : loading || !value ? (
        <Note>Loading trading P&L…</Note>
      ) : (
        <Chart data={value} height={height} />
      )}
      <Periods
        period={period}
        all
        profile={{ ...c, selected: c.card }}
        choose={(p) => {
          if (p !== '1Y') choose(p);
        }}
      />
    </View>
  );
}
