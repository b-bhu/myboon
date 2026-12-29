import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { MarketChart } from '@/features/charts';
import { semantic, tokens } from '@/theme';
import { change, hasGaps, oddsRanges, partial, percent, stamp, type OddsRange, type RoundBounds } from '../catalog/oddsAdapter';
import { useOddsHistory, type OddsAsset, type OddsStream } from '../catalog/selectionHistory';
import { usePolymarketMarketStream } from '../usePolymarketMarketStream';
import { MultiLineChart } from './MultiLineChart';

type Props = {
  assets: OddsAsset[];
  stream?: OddsStream;
  attempt?: number;
  range?: OddsRange;
  onRange?: (range: OddsRange) => void;
  round?: RoundBounds;
};

const limits = [0, 1];

/** Charts never receive an order callback. Binary and Fast reuse the detail's
 * stream. A comparison watches prices only for the explicitly chosen lines. */
export function OddsHistory({ assets, stream, attempt = 0, range = '1D', onRange, round }: Props) {
  const { width } = useWindowDimensions();
  const [retry, setRetry] = useState(0);
  const [selection, select] = useState<{ key: string; time: number }>();
  const comparison = usePolymarketMarketStream(stream ? [] : assets.filter(a => a.live).map(a => a.assetId),
    { books: false, enabled: !stream });
  const history = useOddsHistory(assets, stream ?? comparison, range, attempt + retry, round);
  const { lines, window, key, loading, failed, stale } = history;
  useFocusEffect(useCallback(() => () => select(undefined), []));
  const times = [...new Set(lines.flatMap(points => points.map(p => p.timeMs)))].sort((a, b) => a - b);
  const inspecting = selection?.key === key && times.includes(selection.time);
  const time = inspecting ? selection.time : times.at(-1);
  const inspect = (t?: number) => select(t == null ? undefined : { key, time: t });
  const thin = lines.some(line => line.length < 2);
  const incomplete = lines.some(line => partial(line, window));
  const first = lines[0] ?? [];
  const single = assets.length === 1 && !hasGaps(first, window.bucketMs);
  const rows = assets.map((asset, i) => {
    // Exact timestamp join. A price from a different instant cannot be compared
    // at the crosshair, even if it's the nearest observation for this side.
    const point = inspecting ? lines[i].find(item => item.timeMs === time) : lines[i].at(-1);
    const sample = point && point.timeMs !== time ? '   ' + stamp(point.timeMs) : '';
    const value = point ? percent(point.value) + '   ' + change(point.value, lines[i][0].value) + sample :
      lines[i].length ? 'No sample at this time' : 'History unavailable';
    return { ...asset, text: asset.label + '   ' + value };
  });
  const clock = time != null ? stamp(time) : '';
  const status = inspecting ? 'Inspecting' : stale || failed ? 'Stale' : 'Latest sample';
  const caption = [status, clock, ...rows.map(r => r.text), 'Change in percentage points from first sample'].join(', ');
  return <View style={s.body}>
    {!!onRange && !round && <View style={s.tabs} accessibilityRole="tablist">
      {oddsRanges.map(name => <Pressable accessibilityRole="tab" key={name} accessibilityLabel={'Odds history ' + name}
        accessibilityState={{ selected: range === name }} onPress={() => onRange(name)}
        style={[s.button, range === name && s.selected]}><Text style={s.link}>{name}</Text></Pressable>)}
    </View>}
    {loading && <ActivityIndicator accessibilityLabel="Loading odds history" color={tokens.colors.accent} />}
    {time != null && <>
      <View accessible accessibilityRole="adjustable" accessibilityLabel="Probability history"
        accessibilityValue={{ text: caption }} accessibilityHint="Adjust to inspect samples. Activate to return to latest."
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
        onAccessibilityAction={({ nativeEvent: { actionName } }) => {
          const index = times.indexOf(time);
          if (actionName === 'activate') inspect();
          else if (actionName === 'increment') inspect(times[index + 1]);
          else if (actionName === 'decrement') inspect(times[Math.max(0, index - 1)]);
        }}>
        <Text style={s.note}>{status}   {clock}</Text>
        {rows.map(row => <Text key={row.assetId} style={[s.value, { color: row.color }]}>{row.text}</Text>)}
        <Text style={s.note}>Change from first sample</Text>
      </View>
      {/* Socket data can precede history. Re-open V2 once with the actual sample count. */}
      {single ? <MarketChart key={key + history.hasSnapshot} preset="v2" marketKey={assets[0].conditionId} seriesKey={key}
        mode="line" series={{ kind: 'points', data: first }} height={186}
        includePrices={limits} formatPrice={percent} formatAxisPrice={percent}
        formatTime={ms => range === '1W' ? stamp(ms).slice(5, 10) : stamp(ms).slice(11, 16)}
        formatInspectionTime={stamp} accessibilityLabel={assets[0].label + ' probability'}
        initialVisibleCandles={first.length} maximumVisibleCandles={Math.max(first.length, 34)}
        clearInspectionOnRelease onPointSelectionChange={point => inspect(point?.timeMs)} />
        : <MultiLineChart key={key} width={width - 2 * tokens.spacing.lg} height={180}
          gapSeconds={window.bucketMs * 1.5 / 1000} selectedTime={inspecting ? time / 1000 : undefined}
          onInspect={t => inspect(t == null ? undefined : Math.round(t * 1000))}
          series={assets.map(({ color, label }, i) => ({ color, label,
            points: lines[i].map(point => ({ t: point.timeMs / 1000, p: point.value })),
          }))} />}
      {thin ? <Text style={s.note}>Too few observations for a trend.</Text> :
        incomplete && <Text style={s.note}>Partial history. Gaps have no recorded prices.</Text>}
    </>}
    {stale && <Text style={s.note}>Live prices unavailable. Showing recorded observations only.</Text>}
    {failed ? <Text style={s.note}>Couldn’t load history. Earlier samples may be stale.</Text> :
      !loading && !times.length && <Text style={s.note}>No odds history for this window.</Text>}
    {!loading && (failed || thin || stale) && <Pressable style={s.retry} accessibilityRole="button"
      accessibilityLabel="Retry odds history" onPress={() => setRetry(n => n + 1)}>
      <Text style={s.link}>Retry odds history</Text>
    </Pressable>}
  </View>;
}

const s = StyleSheet.create({
  body: { gap: 6 },
  tabs: { flexDirection: 'row' },
  button: { minHeight: 44, flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: tokens.radius.md },
  selected: { backgroundColor: semantic.background.lift },
  note: { fontSize: 12, color: semantic.text.dim },
  value: { fontSize: 15, fontWeight: '700', paddingVertical: 2 },
  link: { color: tokens.colors.accent, fontWeight: '700' },
  retry: { minHeight: 44, justifyContent: 'center' },
});
