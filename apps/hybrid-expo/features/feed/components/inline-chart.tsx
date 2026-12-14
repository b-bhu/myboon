import { useRef } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { FEED_TOKENS, monoFontFamily } from '../feed-design';
import { formatFeedUsd } from '../feed-format';
import { activityThrough, type ReplayLine } from '../inline-replay';

const c = FEED_TOKENS.colors;
const palette = [c.accent, c.up, c.text, c.down];
export const stamp = (iso: string) => new Date(iso).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const pct = (value: number | null) => value === null ? '—' : value.toFixed(1) + '%';

export function InlineChart({ lines, index, playing, play, inspect, reduced }: {
  lines: ReplayLine[]; index: number; playing?: boolean; play?: () => void;
  inspect?: (index: number) => void; reduced?: boolean;
}) {
  const first = lines[0]!.history;
  const compare = lines.length > 1;
  const last = first.points.length - 1;
  const cursor = Math.min(index, last);
  const point = first.points[cursor]!;
  const values = lines.map(({ history }) => history.points.slice(0, cursor + 1)
    .map(p => compare ? 100 * (p.close / history.points[0]!.close - 1) : p.close));
  const low = Math.min(...values.flat()), high = Math.max(...values.flat());
  const x = (i: number) => 6 + 308 * i / last;
  const y = (p: number) => low === high ? 52 : 96 - 88 * (p - low) / (high - low);
  const text = stamp(point.time) + ', ' + lines.map(({ asset, history }) =>
    asset.symbol + ' ' + formatFeedUsd(history.points[cursor]!.close)).join(', ');
  const width = useRef(320);
  const select = (location: number) => inspect?.(((location / width.current) * 320 - 6) / 308 * last);
  const gesture = PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 4 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderGrant: event => select(event.nativeEvent.locationX),
    onPanResponderMove: event => select(event.nativeEvent.locationX),
    onPanResponderTerminate: () => inspect?.(cursor),
  });
  return <View style={styles.frame} accessible={!inspect} accessibilityLabel={!inspect ? text : undefined}>
    <View style={styles.row}>
      <Text style={styles.pair}>{compare ? 'Compare · change from start' : lines[0]!.asset.assetKey === 'solana'
        ? 'SOL / USDC · Orca' : lines[0]!.asset.name + ' · USD'}</Text>
      {play ? <Pressable accessibilityRole="button" hitSlop={6} onPress={play} style={({ pressed }) => [styles.control, pressed && styles.pressed]}>
        <Text style={styles.link}>{playing ? 'Pause' : cursor === last ? 'Replay' : reduced ? 'Next' : 'Play'}</Text>
      </Pressable> : null}
    </View>
    <View style={styles.row}>
      {!compare ? <Text style={styles.stat}>{formatFeedUsd(point.close)}</Text> : null}
      <Text style={styles.dim}>{stamp(point.time)}</Text>
    </View>
    <View onLayout={event => { width.current = Math.max(1, event.nativeEvent.layout.width); }}
      {...(inspect ? gesture.panHandlers : {})}
      accessible={!!inspect} accessibilityRole={inspect ? 'adjustable' : undefined}
      accessibilityLabel="Hourly close" accessibilityValue={{ min: 0, max: last, now: cursor, text }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={event => inspect?.(cursor + (event.nativeEvent.actionName === 'increment' ? 1 : -1))}>
      <Pressable disabled={!inspect} accessible={false} onPress={event => select(event.nativeEvent.locationX)}>
        <View pointerEvents="none">
          <Svg width="100%" height={inspect ? 134 : 72} viewBox="0 0 320 110" preserveAspectRatio="none">
            {values.map((series, i) => {
              const d = series.map((v, j) => (j ? 'L' : 'M') + x(j) + ' ' + y(v)).join(' ');
              const color = compare ? palette[i % palette.length]! : series[cursor]! >= series[0]! ? c.up : c.down;
              return <Path key={i} d={d} fill="none" stroke={color} strokeWidth={2.4} strokeLinejoin="round" />;
            })}
            {!compare ? <Path d={values[0]!.map((v, j) => (j ? 'L' : 'M') + x(j) + ' ' + y(v)).join(' ') +
              ' L' + x(cursor) + ' 105 L6 105 Z'} fill={c.text} opacity={0.07} /> : null}
            {values.map((series, i) => <Circle key={i} cx={x(cursor)} cy={y(series[cursor]!)} r={4} fill={compare ? palette[i % palette.length] : c.text} />)}
          </Svg>
          {inspect ? <View style={styles.track}><View style={[styles.knob, { left: (cursor / last * 100) + '%' as `${number}%` }]} /></View> : null}
        </View>
      </Pressable>
    </View>
    {inspect ? <>
      <View style={styles.row}>
        {[0, last].map(i => <Pressable key={i} accessibilityRole="button" onPress={() => inspect(i)}
          style={({ pressed }) => [styles.control, pressed && styles.pressed]}>
          <Text style={styles.link}>{i ? 'Last close' : 'Start'}</Text>
        </Pressable>)}
      </View>
      {lines.map(({ asset, history, activity }, i) => {
        const totals = activityThrough({ asset, history, activity }, cursor);
        return <View key={asset.assetKey} style={{ gap: 4 }}>
          {compare ? <Text style={[styles.pair, { color: palette[i % palette.length] }]}>
            {asset.symbol} · {pct(values[i]![cursor]!)} · {formatFeedUsd(history.points[cursor]!.close)}
          </Text> : null}
          <Text style={styles.dim}>Volume {totals.volume === null ? '—' : formatFeedUsd(totals.volume, true)} · Trades {totals.trades ?? '—'}</Text>
          <Text style={styles.dim}>Classified USD · Buy {pct(totals.buy)} · Sell {pct(totals.sell)}</Text>
          {activity?.attribution && activity.attribution !== history.attribution ? <Text style={styles.dim}>{activity.attribution}</Text> : null}
        </View>;
      })}
    </> : null}
    <Text style={styles.dim}>Hourly closes · {stamp(first.from)} – {stamp(first.to)}</Text>
    {first.baseline ? <Text style={styles.dim}>Publication baseline · {stamp(first.baseline.time)}</Text> : null}
    <Text style={styles.dim}>{Array.from(new Set(lines.map(line => line.history.attribution))).join(' · ')}</Text>
  </View>;
}

const styles = StyleSheet.create({
  frame: { gap: 6, marginTop: 8, padding: 10, borderWidth: 1, borderColor: c.border, borderRadius: 8 },
  pair: { color: c.text, fontSize: 14, fontWeight: '700', flexShrink: 1 },
  dim: { color: c.textDim, fontSize: 12, lineHeight: 17 },
  stat: { color: c.text, fontSize: 20, fontWeight: '700', fontFamily: monoFontFamily() },
  link: { color: c.accent, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' },
  control: { paddingHorizontal: 8, minHeight: 38, justifyContent: 'center' },
  pressed: { opacity: 0.6 },
  track: { height: 3, backgroundColor: c.border, marginHorizontal: 7, marginVertical: 13 },
  knob: { width: 14, height: 14, marginLeft: -7, marginTop: -5, borderRadius: 7, backgroundColor: c.accent },
});
