import { useRef } from 'react';
import { useWindowDimensions, Pressable, Text, View, StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { yForPrice, type MarketChartGeometry } from '@/features/charts/market-chart.geometry';
import { decimal, indicative, step, units } from './draft';

export const gold = '#FFD166',
  mint = '#06D6A0',
  pink = '#FF8196',
  dark = '#031F2C',
  dim = '#9CB8C2',
  ink = '#F5FAFC',
  raised = '#0A4A60',
  ground = '#063343';
export function money(n: string) {
  if (!n) return '—';
  const [a, b] = n.split('.');
  return '$' + a.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (b == null ? '' : '.' + b);
}
export type Level = { name: string; value: string; color: string; set?: (value: string) => void };
function Tag({
  g,
  level,
  tick,
  column,
  solo,
  top,
}: {
  g: MarketChartGeometry;
  level: Level;
  tick: bigint;
  column: number;
  solo: boolean;
  top?: number;
}) {
  const { name, color, value, set } = level;
  const basis = useRef({ price: 0, ratio: 0 });
  const gesture = Gesture.Pan()
    .enabled(!!set)
    .runOnJS(true)
    .minDistance(3)
    .onStart(() => {
      basis.current = { price: Number(value), ratio: (g.maximumPrice - g.minimumPrice) / g.priceHeight };
    })
    .onUpdate((e) => {
      const next = indicative(basis.current.price - e.translationY * basis.current.ratio, tick);
      if (next) set?.(next);
    });
  const y = yForPrice(g, Number(value));
  const w = g.plotRight / 3;
  const stacked = top !== undefined;
  const center = (top ?? 0) + 18;
  return (
    <>
      {y >= g.plotTop && y <= g.priceBottom && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: y,
            width: g.plotRight,
            borderWidth: 0.6,
            borderColor: color,
            borderStyle: 'dashed',
          }}
        />
      )}
      {stacked && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 8,
            top: Math.min(center, y),
            width: 3,
            height: Math.abs(y - center),
            backgroundColor: color,
          }}
        />
      )}
      <GestureDetector gesture={gesture}>
        <View
          accessibilityLabel={name + ' ' + money(value)}
          accessible
          style={{
            position: 'absolute',
            left: stacked ? 4 : 4 + column * w,
            height: stacked ? 36 : undefined,
            justifyContent: 'center',
            top: top ?? Math.max(0, Math.min(g.priceBottom - 21, y - 11)),
            backgroundColor: color,
            borderRadius: 6,
            padding: 4,
            maxWidth: stacked || solo ? g.plotRight - 8 : w - 3,
          }}
        >
          <Text
            adjustsFontSizeToFit
            numberOfLines={1}
            style={{ fontWeight: '700', fontSize: g.width < 360 ? 10 : 11, color: dark }}
          >
            {set && !stacked && g.width >= 360 ? '= ' : ''}
            {name} {money(value)}
          </Text>
        </View>
      </GestureDetector>
    </>
  );
}
export function Levels({
  geometry: g,
  levels,
  tick,
}: {
  geometry: MarketChartGeometry;
  levels: Level[];
  tick: bigint;
}) {
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale > 1.25 || levels.some((l) => money(l.value).length > 12);
  const tops = new Map<Level, number>();
  if (stacked) {
    const descending = [...levels].sort((a, b) => Number(b.value) - Number(a.value));
    let next = g.plotTop;
    descending.forEach((level, i) => {
      const latest = g.priceBottom - 36 - (descending.length - i - 1) * 40;
      const top = Math.min(latest, Math.max(next, yForPrice(g, Number(level.value)) - 18));
      tops.set(level, top);
      next = top + 40;
    });
  }
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {levels.map((level) => (
        <Tag
          key={level.name}
          top={tops.get(level)}
          {...{ g, tick, level }}
          solo={levels.length === 1 && level.name === 'Limit'}
          column={level.name === 'TP' ? 2 : level.name === 'SL' ? 1 : 0}
        />
      ))}
    </View>
  );
}
export function Ruler({
  value,
  tick,
  set,
  mark,
}: {
  value: string;
  tick: bigint;
  set?: (v: string) => void;
  mark: number | null;
}) {
  const start = useRef(value);
  const pan = Gesture.Pan()
    .enabled(!!set)
    .runOnJS(true)
    .activeOffsetY([-4, 4])
    .onStart(() => {
      start.current = value;
    })
    .onUpdate((e) => set?.(step(start.current, tick, Math.round(e.translationY / 12))));
  return (
    <View style={{ gap: 6, paddingVertical: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={s.label}>Price · USD</Text>
        <Text style={s.label}>vs mark</Text>
      </View>
      <GestureDetector gesture={pan}>
        <View style={{ minHeight: 166, justifyContent: 'center' }}>
          {units(value) > 0n ? (
            Array.from({ length: 7 }, (_, index) => {
              const count = 3 - index;
              const row = step(value, tick, count * 2);
              const style = [s.label, { color: count === 0 ? gold : dim }];
              return (
                <Pressable
                  key={index}
                  disabled={!set}
                  accessibilityRole={set ? 'button' : undefined}
                  accessibilityLabel={set ? 'Set limit ' + row : row}
                  onPress={() => set?.(row)}
                  style={{ minHeight: 23, alignItems: 'center', flexDirection: 'row', gap: 6 }}
                >
                  <Text style={style}>{row}</Text>
                  <View
                    style={{
                      flex: 1,
                      borderBottomWidth: count === 0 ? 2 : StyleSheet.hairlineWidth,
                      borderColor: count === 0 ? gold : raised,
                    }}
                  />
                  <Text style={style}>{mark ? ((Number(row) / mark - 1) * 100).toFixed(4) + '%' : '—'}</Text>
                </Pressable>
              );
            })
          ) : (
            <Text style={s.label}>Reference unavailable</Text>
          )}
        </View>
      </GestureDetector>
      <Text style={s.label}>Depth unavailable · ${decimal(tick)} tick</Text>
    </View>
  );
}
const s = StyleSheet.create({ label: { fontSize: 12, color: dim, fontVariant: ['tabular-nums'] } });
