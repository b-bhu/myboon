import { memo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { plotIndex } from '../meteora.chart-adapter';
import { METEORA_COLORS as c } from '../meteora.theme';

export type Plot = {
  heights: readonly (number | null)[];
  focus: number;
  labels: string[];
  values: readonly (number | null)[];
  depth?: { base: string; quote: string };
  metric: 'Liquidity' | 'Fees' | 'Volume';
};

function amount(value: number | null, quote?: string) {
  if (value == null) return 'No observation';
  if (!quote && value > 0 && value < 0.01) return '<$0.01';
  const digits = value > 0 && value < 0.01 ? value.toPrecision(3)
    : value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return quote ? digits + ' ' + quote : '$' + digits;
}

const Column = memo(function Column({ height, marker, picked, color }: {
  height: number | null; marker: boolean; picked: boolean; color: string;
}) {
  return <View style={s.column}>
    {marker && <View style={s.marker} />}
    {height == null ? <Text style={s.gap}>×</Text> :
      <View style={{ height: height * 196, backgroundColor: picked ? c.accent : color }} />}
    {picked && <View style={[s.dot, { bottom: Math.max(0, (height ?? 0) * 196 - 5) }]} />}
  </View>;
});

export function PoolBars({ plot }: { plot: Plot }) {
  const { focus, heights, values, labels, depth, metric } = plot;
  const [choice, setChoice] = useState<number | null>(null);
  const width = useRef(0);
  const selected = choice ?? focus;
  const initial = selected === focus;
  const key = labels[selected];
  const partial = values.some(value => value == null);
  const value = amount(values[selected], depth?.quote);
  const peak = initial && values[selected] !== 0;
  const label = depth ? initial ? 'Liquidity at current price' : 'Liquidity at ' + key
    : (peak ? 'Peak hourly ' : 'Hourly ') + metric.toLowerCase();
  const move = (x: number) => {
    if (width.current > 0) setChoice(plotIndex(x, width.current, values.length));
  };
  return <View>
    <View style={s.header}>
      <View style={s.readout}>
        <Text style={s.note} numberOfLines={1} adjustsFontSizeToFit>{label}</Text>
        <Text style={s.value} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      </View>
      <View style={s.side}>
        {!depth && <Text style={s.hour}>{key} UTC</Text>}
        {initial ? <Text style={s.note}>↔ Drag to inspect</Text> :
          <Pressable hitSlop={8} accessibilityRole="button" onPress={() => setChoice(null)}>
            <Text style={s.reset}>↩ {depth ? 'Current price' : 'Peak hour'}</Text>
          </Pressable>}
      </View>
    </View>
    <View accessible accessibilityRole="adjustable" accessibilityLabel={depth ? 'Liquidity by price' : metric + ' by hour'}
      accessibilityValue={{ min: 0, max: labels.length - 1, now: selected, text: key + (depth ? ', ' : ' UTC, ') + value }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => setChoice(Math.min(labels.length - 1,
        Math.max(0, selected + (nativeEvent.actionName === 'increment' ? 1 : -1))))}
      onLayout={e => { width.current = e.nativeEvent.layout.width; }}
      onStartShouldSetResponder={() => true}
      onResponderGrant={event => move(event.nativeEvent.locationX)}
      onResponderMove={event => move(event.nativeEvent.locationX)}
      style={s.plot}>
      <View pointerEvents="none" style={s.grid}>
        {[0, 1, 2, 3].map(i => <View key={i} style={s.guide} />)}
      </View>
      <View pointerEvents="none" style={[s.columns, !depth && s.hourly]}>
        {heights.map((height, i) => <Column key={i} height={height} picked={selected === i} marker={i === focus}
          color={depth ? i < focus ? c.reserveY : c.reserveX : c.primary} />)}
      </View>
    </View>
    <View style={s.axis}>
      {[0, Math.floor(labels.length / 2), labels.length - 1].map(i => (
        <Text key={i} numberOfLines={1} adjustsFontSizeToFit
          style={[s.tick, i === focus && depth && s.center]}>{labels[i]}</Text>
      ))}
    </View>
    {depth ? <View style={s.legend}>
      <View style={[s.key, { backgroundColor: c.reserveY }]} /><Text style={s.note}>{depth.quote}</Text>
      <View style={[s.key, s.second, { backgroundColor: c.reserveX }]} /><Text style={s.note}>{depth.base}</Text>
    </View> : <View style={s.footer}>
      <Text style={s.note}>Hourly · UTC</Text>
      <Text style={s.note}>{partial ? '× Missing hour' : 'Last 24 complete hours'}</Text>
    </View>}
  </View>;
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 62 },
  readout: { flex: 1, gap: 4 },
  note: { fontSize: 12, color: c.textDim },
  side: { gap: 4, alignItems: 'flex-end' },
  hour: { fontSize: 15, color: c.text, fontWeight: '600', fontVariant: ['tabular-nums'] },
  reset: { color: c.accent, fontSize: 13, paddingVertical: 3 },
  value: { color: c.text, fontWeight: '700', fontSize: 22, fontVariant: ['tabular-nums'] },
  plot: { height: 212, borderBottomWidth: 1, borderColor: c.border },
  grid: { ...StyleSheet.absoluteFillObject },
  guide: { flex: 1, borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  columns: { flex: 1, flexDirection: 'row', gap: 1 },
  hourly: { gap: 3 },
  column: { flex: 1, justifyContent: 'flex-end' },
  marker: { position: 'absolute', left: '50%', height: '100%', borderLeftWidth: 1, borderColor: c.textDim },
  dot: { position: 'absolute', alignSelf: 'center', width: 10, height: 10, borderRadius: 5, backgroundColor: c.accent, borderWidth: 1, borderColor: c.screen },
  gap: { fontSize: 9, color: c.textDim, textAlign: 'center' },
  axis: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  tick: { color: c.textDim, fontSize: 11, fontVariant: ['tabular-nums'], maxWidth: '33%' },
  center: { color: c.text, fontWeight: '700' },
  legend: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 40 },
  second: { marginLeft: 16 },
  key: { width: 9, height: 9, borderRadius: 2 },
  footer: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 40 },
});
