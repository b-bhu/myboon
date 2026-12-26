import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { memo, useMemo, useRef } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { TokenIcon } from '@/components/TokenIcon';
import { METEORA_COLORS as c } from '@/features/meteora/meteora.theme';
import { formatUsdCompact, NO_DATA } from '@/lib/format';
import { type Row, type Column, type Options, selectedSort, spark, price, delta } from './model';

const usd = (v: number | null) => (v === 0 ? '$0' : formatUsdCompact(v));
const tone = (v: number | null) => (v === null || v === 0 ? c.textDim : v > 0 ? c.positive : c.negative);
const Chart = memo(function Chart({ row }: { row: Row }) {
  const d = spark(row.points);
  return (
    <View style={{ height: 19 }}>
      {d.includes('L') ? (
        <Svg width={72} height={18} viewBox="0 0 96 19">
          <Path d={d} fill="none" stroke={tone(row.change)} strokeWidth={1.5} />
        </Svg>
      ) : null}
    </View>
  );
});
type Props = {
  rows: Row[];
  options: Options;
  saved: Set<string> | null;
  sort: (key: Column) => void;
  toggle: (id: string) => void;
  open: (symbol: string, marketId: string) => void;
  pulling: boolean;
  pull: () => void;
};
export function Table({ rows, options, saved, sort, toggle, open, pulling, pull }: Props) {
  const x = useRef(new Animated.Value(0)).current;
  const shift = useMemo(() => Animated.multiply(x, -1), [x]);
  const { width } = useWindowDimensions();
  const narrow = width < 365;
  const market = (narrow ? 146 : 168) * 0.75,
    change = (narrow ? 63 : 73) * 0.75;
  const viewport = width - market - change - StyleSheet.hairlineWidth;
  const markWidth = Math.min(88, Math.max(78, viewport * 0.5));
  const metricWidth = Math.max(76, (viewport - markWidth) / 2);
  const active = selectedSort(options);
  function heading(key: Column, label: string, w: number) {
    const current = active.key === key;
    return (
      <Pressable
        key={key}
        accessibilityRole="button"
        accessibilityLabel={
          'Sort by ' + label + (current ? (active.asc ? ', ascending' : ', descending') : '')
        }
        onPress={() => sort(key)}
        style={[s.head, { width: w }, key === 'market' && { alignItems: 'flex-start', paddingLeft: 26 }]}
      >
        <Text style={[s.caption, current && { color: c.accent }]}>
          {label}
          {current ? (active.asc ? ' ↑' : ' ↓') : ''}
        </Text>
      </Pressable>
    );
  }
  return (
    <View style={{ flex: 1 }}>
      <View style={[s.line, s.rule]}>
        {heading('market', 'Market', market)}
        {heading('change', '24h %', change)}
        <View style={s.clip}>
          <Animated.View
            style={[s.line, { width: markWidth + 2 * metricWidth, transform: [{ translateX: shift }] }]}
          >
            {heading('price', 'Price', markWidth)}
            {heading('volume', 'Vol 24h', metricWidth)}
            {heading('oi', 'OI', metricWidth)}
          </Animated.View>
        </View>
      </View>
      <ScrollView
        testID="phoenix-vertical"
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} tintColor={c.primary} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        <View style={[s.line, { alignItems: 'flex-start' }]}>
          <View style={{ width: market + change }}>
            {rows.map((r) => {
              const selected = saved?.has(r.id) ?? false;
              return (
                <View key={r.id} style={[s.line, s.row]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={(selected ? 'Unsave ' : 'Save ') + r.label}
                    accessibilityState={{ selected }}
                    disabled={!saved}
                    style={s.star}
                    onPress={() => toggle(r.id)}
                  >
                    <MaterialIcons
                      name={selected ? 'star' : 'star-border'}
                      size={18}
                      color={selected ? c.accent : c.textDim}
                    />
                  </Pressable>
                  <Pressable
                    style={[s.line, { flex: 1, height: '100%' }]}
                    accessibilityRole="button"
                    disabled={!r.route}
                    accessibilityLabel={[
                      r.label,
                      r.name,
                      r.leverage ? r.leverage + ' times' : '',
                      options.window +
                        ' change ' +
                        (r.change === null
                          ? 'unavailable'
                          : (r.change < 0 ? 'down ' : r.change > 0 ? 'up ' : '') +
                            delta(Math.abs(r.change)).replace('+', '')),
                      'Price ' + price(r.price, r.asset === 'fx'),
                      'Volume ' + usd(r.volume),
                      'Open interest ' + usd(r.oi),
                      r.stale ? 'Stale quote' : '',
                      !r.route ? 'Market link unavailable' : '',
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    onPress={() => r.route && open(r.route, r.id)}
                  >
                    <TokenIcon size={narrow ? 17 : 20} identity={{ iconUrl: r.icon }} letter={r.label[0]} />
                    <View style={{ flex: 1, marginLeft: 2 }}>
                      <View style={s.line}>
                        <Text
                          adjustsFontSizeToFit
                          numberOfLines={1}
                          style={[s.symbol, { fontSize: narrow ? 11 : 13 }]}
                        >
                          {r.label}
                        </Text>
                        <Text style={s.badge}>{r.leverage ? r.leverage + '×' : NO_DATA}</Text>
                      </View>
                      <Text style={s.name} numberOfLines={1}>
                        {r.name}
                      </Text>
                    </View>
                    <Text
                      adjustsFontSizeToFit
                      numberOfLines={1}
                      style={[s.value, { width: change, color: tone(r.change), fontSize: narrow ? 10 : 11 }]}
                    >
                      {delta(r.change)}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
          <Animated.ScrollView
            horizontal
            style={s.clip}
            testID="phoenix-horizontal"
            showsHorizontalScrollIndicator={false}
            directionalLockEnabled
            scrollEventThrottle={16}
            onScroll={Animated.event([{ nativeEvent: { contentOffset: { x } } }], {
              useNativeDriver: Platform.OS !== 'web',
            })}
          >
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
              {rows.map((r) => (
                <Pressable
                  accessible={false}
                  focusable={false}
                  disabled={!r.route}
                  key={r.id}
                  onPress={() => r.route && open(r.route, r.id)}
                  style={[s.line, s.row]}
                >
                  <View style={{ width: markWidth, alignItems: 'flex-end', paddingRight: 3.5 }}>
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={[s.value, { paddingRight: 0 }, r.stale && { color: c.warning }]}
                    >
                      {r.stale ? '◷ ' : ''}
                      {price(r.price, r.asset === 'fx')}
                    </Text>
                    {r.points.some((v) => v !== null) && <Chart row={r} />}
                  </View>
                  <Text numberOfLines={1} adjustsFontSizeToFit style={[s.value, { width: metricWidth }]}>
                    {usd(r.volume)}
                  </Text>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={[s.value, { width: metricWidth }, r.stale && { color: c.warning }]}
                  >
                    {usd(r.oi)}
                  </Text>
                </Pressable>
              ))}
            </View>
          </Animated.ScrollView>
        </View>
      </ScrollView>
    </View>
  );
}
const s = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center' },
  rule: { borderBottomColor: c.border, borderBottomWidth: 1 },
  clip: { flex: 1, overflow: 'hidden', borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: c.border },
  row: { height: 58, borderBottomColor: c.border, borderBottomWidth: StyleSheet.hairlineWidth },
  star: { width: 26, height: '100%', alignItems: 'center', justifyContent: 'center' },
  symbol: { color: c.text, fontWeight: '700', flexShrink: 1 },
  name: { color: c.textDim, fontSize: 10, marginTop: 3 },
  badge: {
    marginLeft: 1.5,
    fontSize: 9,
    color: c.text,
    backgroundColor: c.surfaceLift,
    borderRadius: 4,
    paddingHorizontal: 3,
    paddingVertical: 1,
  },
  value: {
    color: c.text,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
    textAlign: 'right',
    paddingRight: 3.5,
  },
  head: { height: 38, alignItems: 'flex-end', justifyContent: 'center', paddingRight: 3.5 },
  caption: { color: c.textDim, fontWeight: '600', fontSize: 10 },
});
