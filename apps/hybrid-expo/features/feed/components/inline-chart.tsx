import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { FEED_TOKENS, monoFontFamily } from '../feed-design';
import { formatFeedUsd } from '../feed-format';
import { formatSignedPercent } from '../feed-mosaic';
import { activityThrough, type ReplayLine } from '../inline-replay';

const { colors: c, type, space, radius } = FEED_TOKENS;
const palette = [c.text, c.accent, c.up, c.down];
const PREVIEW_HEIGHT = 92;
const symbol = ({ asset }: ReplayLine) => asset.displaySymbol || asset.symbol;
const pairName = (asset: ReplayLine['asset']) =>
  (asset.displaySymbol || asset.symbol) + (asset.assetKey === 'solana' ? ' / USDC · Orca' : ' / USD');
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
function day(iso: string) {
  const date = new Date(iso);
  return months[date.getUTCMonth()] + ' ' + date.getUTCDate();
}
const hour = (iso: string) => new Date(iso).toISOString().slice(11, 16);
export const stamp = (iso: string) => day(iso) + ', ' + new Date(iso).getUTCFullYear() + ' · ' + hour(iso) + ' UTC';

type ChartProps = {
  lines: ReplayLine[]; index: number; playing?: boolean; play?: () => void;
  inspect?: (index: number) => void; reduced?: boolean;
};

function Change({ value }: { value: number }) {
  return <Text style={[styles.number, { color: value > 0 ? c.up : value < 0 ? c.down : c.textDim }]}>
    {formatSignedPercent(value)}
  </Text>;
}

function Activity({ line, cursor }: { line: ReplayLine; cursor: number }) {
  const { volume, trades, buy, sell } = activityThrough(line, cursor);
  const classified = buy !== null && sell !== null;
  // Undefined activity is still loading or has a separate retry prompt.
  const note = line.history.baseline && cursor === 0 ? 'Price only at baseline'
    : line.activity === undefined || classified ? null
    : volume === null && trades === null ? 'Activity totals unavailable'
    : trades === null ? 'Only volume available'
    : volume === null ? 'Only trade count available'
    : null;
  return <>
    <View style={styles.row}>
      <Text style={styles.dim}>Volume <Text style={styles.number}>{volume === null ? '—' : formatFeedUsd(volume, true)}</Text></Text>
      <Text style={styles.dim}>Trades <Text style={styles.number}>{trades?.toLocaleString('en-US') ?? '—'}</Text></Text>
    </View>
    <View style={styles.breakdown}>
      {classified ? <View style={styles.bar}>
        <View style={{ backgroundColor: c.up, flex: buy }} />
        <View style={{ backgroundColor: c.down, flex: sell }} />
      </View> : note ? <Text style={styles.dim}>{note}</Text> : null}
    </View>
    <View style={styles.row}>
      <Text style={[styles.dim, classified && { color: c.up }]}>Buy {buy === null ? '—' : buy.toFixed(1) + '%'}</Text>
      <Text style={styles.dim}>Classified USD</Text>
      <Text style={[styles.dim, classified && { color: c.down }]}>Sell {sell === null ? '—' : sell.toFixed(1) + '%'}</Text>
    </View>
  </>;
}

// Only mount when the validated series contains at least two closes.
function Plot({ values, cursor, times, inspect, text }: {
  values: number[][]; cursor: number; times: string[]; inspect: ChartProps['inspect']; text: string;
}) {
  const [width, setWidth] = useState(320);
  const height = inspect ? 144 : PREVIEW_HEIGHT;
  const last = times.length - 1;
  const compare = values.length > 1;
  const low = Math.min(...values.flat()), high = Math.max(...values.flat());
  const x = (i: number) => 7 + (width - 14) * i / last;
  const y = (value: number) => low === high ? height / 2 : height - 8 - (height - 16) * (value - low) / (high - low);
  const select = (location: number) => inspect?.(Math.max(0, Math.min(last, Math.round((location - 7) / (width - 14) * last))));
  // A drag can span many cursor renders. Keep one responder for the whole gesture.
  const seek = useRef(select);
  useLayoutEffect(() => { seek.current = select; });
  const gesture = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 4 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderGrant: event => seek.current(event.nativeEvent.locationX),
    onPanResponderMove: event => seek.current(event.nativeEvent.locationX),
  }), []);
  const ticks = width >= 310 && last >= 48 ? [0, Math.round(last / 2), last] : [0, last];
  return <View onLayout={event => setWidth(Math.max(15, event.nativeEvent.layout.width))}
    {...(inspect ? gesture.panHandlers : {})}
    accessible={!!inspect} accessibilityRole={inspect ? 'adjustable' : undefined}
    accessibilityLabel="Hourly close" accessibilityValue={{ min: 0, max: last, now: cursor, text }}
    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
    onAccessibilityAction={event => inspect?.(Math.min(last, Math.max(0, cursor + (event.nativeEvent.actionName === 'increment' ? 1 : -1))))}>
    <Pressable disabled={!inspect} accessible={false} onPress={event => select(event.nativeEvent.locationX)}>
      <View pointerEvents="none">
        <Svg width="100%" height={height} viewBox={'0 0 ' + width + ' ' + height} preserveAspectRatio="none">
          {[0.2, 0.5, 0.8].map(f => <Path key={f} d={'M7 ' + height * f + 'H' + (width - 7)}
            stroke={c.border} strokeWidth={1} opacity={0.55} />)}
          {inspect ? <Path d={'M' + x(cursor) + ' 4V' + (height - 4)}
            stroke={c.accent} strokeDasharray="3 4" opacity={0.65} /> : null}
          {cursor > 0 ? values.map((series, i) => {
            const d = series.map((v, j) => (j ? 'L' : 'M') + x(j) + ' ' + y(v)).join(' ');
            return <Fragment key={i}>
              {!compare ? <Path d={d + ' L' + x(cursor) + ' ' + height + 'H7Z'} fill={c.text} fillOpacity={0.07} /> : null}
              <Path d={d} stroke={palette[i % palette.length]} strokeLinejoin="round" strokeWidth={2} fill="none" />
            </Fragment>;
          }) : null}
          {values.map((series, i) => <Circle key={i} cx={x(cursor)} cy={y(series[cursor]!)} r={4.5}
            fill={compare ? palette[i % palette.length] : c.accent} stroke={c.screen} strokeWidth={1.5} />)}
        </Svg>
        <View style={styles.row}>
          {ticks.map(i => <Text key={i} style={styles.axis}>{day(times[i]!)} {hour(times[i]!)}</Text>)}
        </View>
        {inspect ? <View style={styles.track}>
          <View style={[styles.progress, { width: x(cursor) - 7 }]} />
          <View style={[styles.knob, { left: x(cursor) - 14 }]} />
        </View> : null}
      </View>
    </Pressable>
  </View>;
}

// Match the loaded card's text metrics and plot height. Only the published
// pair and time window are known here. Never draw a synthetic price line.
export function PreviewPlaceholder({ asset }: { asset: ReplayLine['asset'] }) {
  if (!asset.chart) return null;
  const { from, to } = asset.chart;
  const hours = (Date.parse(to) - Date.parse(from)) / 3_600_000;
  const first = new Date(Date.parse(from) + 3_600_000).toISOString();
  return <View style={styles.frame} accessible accessibilityState={{ busy: true }}
    accessibilityLabel={'Loading ' + pairName(asset) + ' price history'}>
    <View style={styles.row}>
      <Text style={styles.pair}>{pairName(asset)}</Text>
      <View style={styles.pendingPrice} />
      {hours > 1 ? <Text style={styles.axis}>{hours}H</Text> : null}
    </View>
    {hours > 1 ? <View>
      <View style={styles.pendingPlot}>
        {[0, 1, 2].map(i => <View key={i} style={styles.gridLine} />)}
      </View>
      <View style={styles.row}>
        <Text style={styles.axis}>{day(first)} {hour(first)}</Text>
        <Text style={styles.axis}>{day(to)} {hour(to)}</Text>
      </View>
    </View> : <Text style={styles.dim}>{stamp(to)}</Text>}
    <View style={styles.pendingFooter}><View style={styles.pendingSource} /></View>
  </View>;
}

export function InlineChart({ lines, index, playing, play, inspect, reduced }: ChartProps) {
  const first = lines[0]!;
  const { points, baseline, from, to } = first.history;
  const compare = lines.length > 1;
  const last = points.length - 1;
  const cursor = Math.max(0, Math.min(index, last));
  const point = points[cursor]!;
  const values = lines.map(({ history }) => history.points.slice(0, cursor + 1)
    .map(p => 100 * (p.close / history.points[0]!.close - 1)));
  const pair = (line: ReplayLine) => pairName(line.asset);
  const window = (Date.parse(to) - Date.parse(from)) / 3600000 + 'H';
  const price = <View style={styles.row}>
    <Text style={[styles.number, inspect && styles.stat]}>{formatFeedUsd(point.close)}</Text>
    {cursor > 0 ? <Change value={values[0]![cursor]!} /> : null}
  </View>;
  const kind = first.asset.chart?.kind;
  const context = !last ? 'One hourly close' : baseline ? 'Publication baseline · ' + stamp(baseline.time)
    : compare ? 'Hourly closes' : kind === 'market' ? 'Market context' : kind === 'evidence' ? 'Price move' : 'Hourly closes';
  const source = Array.from(new Set(lines.flatMap(line => [line.history.attribution, line.activity?.attribution]).filter(Boolean))).join(' · ');
  const text = stamp(point.time) + ', ' + lines.map((line, i) =>
    symbol(line) + ' ' + formatFeedUsd(line.history.points[cursor]!.close) + (cursor || compare ? ', ' + formatSignedPercent(values[i]![cursor]!) : '')).join(', ');
  return <View style={styles.frame} accessible={!inspect} accessibilityLabel={!inspect ? [pair(first), text, context, source].join(', ') : undefined}>
    <View style={[styles.row, inspect && last > 0 && styles.heading]}>
      <Text style={styles.pair}>{compare ? 'Compare · change from start' : pair(first)}</Text>
      {!inspect ? price : null}
      {last > 0 ? <Text style={styles.axis}>{window}</Text> : null}
      {last > 0 && play && (!reduced || cursor === last) ? <Pressable accessibilityRole="button" onPress={play} style={({ pressed }) => [styles.control, pressed && styles.pressed]}>
        <Text style={styles.link}>{playing ? 'Pause' : cursor === last ? 'Replay' : 'Play'}</Text>
      </Pressable> : null}
    </View>
    {inspect || !last ? <View style={styles.row}>
      {!compare && inspect ? price : null}
      <Text style={styles.dim}>{stamp(point.time)}</Text>
    </View> : null}
    {last > 0 ? <Plot values={values} cursor={cursor} times={points.map(p => p.time)} inspect={inspect} text={text} /> : null}
    {inspect && last > 0 ? <View style={styles.row}>
      {[
        { label: 'Start', target: 0 },
        { label: 'Previous', target: cursor - 1 },
        { label: 'Next', target: cursor + 1 },
        { label: 'Last', target: last },
      ].map(({ label, target }) => <Pressable key={label} accessibilityRole="button"
        disabled={target < 0 || target > last} onPress={() => inspect(target)}
        style={({ pressed }) => [styles.control, pressed && styles.pressed]}>
        <Text style={[styles.link, (target < 0 || target > last) && styles.disabled]}>{label}</Text>
      </Pressable>)}
    </View> : null}
    {inspect ? lines.map((line, i) => <View key={line.asset.assetKey} style={styles.activity}>
      {compare ? <View style={styles.row}>
        <Text style={[styles.pair, { color: palette[i % palette.length] }]}>● {pair(line)}</Text>
        <Text style={styles.number}>{formatFeedUsd(line.history.points[cursor]!.close)}</Text>
        <Change value={values[i]![cursor]!} />
      </View> : null}
      <Activity line={line} cursor={cursor} />
    </View>) : null}
    <Text style={styles.dim}>{context} · {!inspect && last ? 'UTC · ' : ''}{source}</Text>
  </View>;
}

const styles = StyleSheet.create({
  frame: { gap: space.xs, marginTop: space.sm, padding: space.md, backgroundColor: c.ground, borderWidth: 1, borderColor: c.border, borderRadius: radius.card },
  pendingPrice: { width: '35%', height: 11, backgroundColor: c.lift, borderRadius: radius.chip },
  pendingPlot: { height: PREVIEW_HEIGHT, justifyContent: 'space-between', paddingVertical: PREVIEW_HEIGHT / 5 },
  gridLine: { height: 1, backgroundColor: c.border, opacity: 0.55 },
  pendingFooter: { height: 17, justifyContent: 'center' },
  pendingSource: { width: '58%', height: 8, backgroundColor: c.lift, borderRadius: radius.chip },
  heading: { minHeight: 44 },
  pair: { color: c.text, fontSize: type.secondary, fontWeight: '700', flexShrink: 1 },
  dim: { color: c.textDim, fontSize: type.caption, lineHeight: 17 },
  axis: { color: c.textDim, fontSize: type.label, fontFamily: monoFontFamily() },
  number: { color: c.text, fontSize: type.secondary, fontWeight: '600', fontFamily: monoFontFamily() },
  stat: { fontSize: type.section, fontWeight: '700' },
  link: { color: c.accent, fontWeight: '600', fontSize: type.secondary },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, flexWrap: 'wrap' },
  control: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
  disabled: { color: c.textFaint },
  track: { height: 3, backgroundColor: c.border, marginHorizontal: 7, marginVertical: space.md },
  progress: { height: 3, backgroundColor: c.accent },
  knob: { position: 'absolute', width: 14, height: 14, top: -5, borderRadius: 7, backgroundColor: c.accent },
  activity: { borderTopColor: c.border, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: space.sm, gap: space.xs },
  breakdown: { minHeight: 17, justifyContent: 'center' },
  bar: { backgroundColor: c.border, flexDirection: 'row', height: 4, borderRadius: 2, overflow: 'hidden' },
});
