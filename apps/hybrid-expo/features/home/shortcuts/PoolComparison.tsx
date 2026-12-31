import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useRouter } from 'expo-router';
import { TokenIcon } from '@/components/TokenIcon';
import { tokens } from '@/theme';
import { LauncherMark } from '../components/LauncherMark';
import { byId } from './preferences';
import { measure, metrics, poolVenues, type Metric, type PoolVenue } from './pool-comparison';
import type { ShortcutSection } from './types';

const c = tokens.colors;
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact',
  minimumFractionDigits: 0, maximumFractionDigits: 2 });
const time = (ms: number) => new Date(ms).toLocaleString(undefined,
  { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

type Props = {
  sections: Record<PoolVenue, ShortcutSection>;
  open: (id: 'orca' | 'raydium') => void;
};

export function PoolComparison({ sections, open }: Props) {
  const [metric, select] = useState<Metric>('Liquidity');
  const router = useRouter();
  const values = poolVenues.map(id => measure(sections[id].comparison, metric));
  const max = Math.max(...values.map(n => n ?? 0));
  const times = poolVenues.flatMap(id => sections[id].comparison?.asOf ?? []);
  const oldest = times.length ? Math.min(...times) : undefined;
  return <View style={s.wrap}>
    <View style={s.header}>
      <View style={s.pair}>
        <TokenIcon letter="S" size={21} venueIconUrl={sections.meteora.pairIcons?.[0]} />
        <View style={{ marginLeft: -5 }}><TokenIcon letter="U" size={21} venueIconUrl={sections.meteora.pairIcons?.[1]} /></View>
        <Text accessibilityRole="header" style={s.title}>SOL / USDC</Text>
      </View>
      {oldest != null && <Text style={s.meta}>{time(oldest)}</Text>}
    </View>
    <View style={s.line}>
      {metrics.map(label => <Pressable key={label} accessibilityRole="button"
        accessibilityState={{ selected: metric === label }} onPress={() => select(label)}
        style={[s.tab, label === metric && s.selected]}>
        <Text style={[s.label, label === metric && s.mint]}>{label}</Text>
      </Pressable>)}
    </View>
    <View style={s.line}>
      {poolVenues.map((id, i) => {
        const { comparison: row, loading, retry } = sections[id];
        const value = values[i];
        const price = value == null ? '—' : metric === 'Volume / $1'
          ? value > 0 && value < 0.01 ? '<$0.01' : '$' + value.toFixed(2) : dollars.format(value);
        const height = max && value != null ? 74 * value / max : 0;
        const name = byId[id].name;
        const action = !row ? loading ? 'Loading' : 'Retry' : id === 'meteora' ? 'Open pool' : 'Browse pools';
        return <Pressable key={id} accessibilityRole="button" disabled={!row && loading}
          accessibilityLabel={[name, metric, value == null ? 'unavailable' : price, row && time(row.asOf), action].filter(Boolean).join(', ')}
          style={({ pressed }) => [s.venue, pressed && { opacity: 0.7 }]}
          onPress={() => {
            if (!row) return retry();
            if (id !== 'meteora') return open(id);
            router.push({ pathname: '/markets/meteora/[poolAddress]', params: { poolAddress: row.address } });
          }}>
          <View style={s.chart}>
            <Text adjustsFontSizeToFit numberOfLines={1} style={s.amount}>{price}</Text>
            {height > 0 && <View style={[s.bar, { height }]}>
              <Svg width="100%" height="100%" accessible={false}>
                <Defs><LinearGradient id={id} x1="0%" x2="0%" y1="0%" y2="100%">
                  <Stop offset="0" stopColor={c.viridian} /><Stop offset="1" stopColor={c.viridian} stopOpacity={0.16} />
                </LinearGradient></Defs>
                <Rect width="100%" height="100%" fill={'url(#' + id + ')'} />
              </Svg>
            </View>}
          </View>
          <View style={s.brand}>
            <LauncherMark id={id} size={19} />
            <Text numberOfLines={1} adjustsFontSizeToFit style={s.name}>{name}</Text>
            {row && <MaterialIcons name="chevron-right" size={14} color={c.textDim} />}
          </View>
          {!row && <Text style={s.meta}>{action}</Text>}
        </Pressable>;
      })}
    </View>
    {metric === 'Volume / $1' && <Text style={s.meta}>Trading volume over 24h per $1 of liquidity at this snapshot. Earnings depend on fees and price ranges.</Text>}
  </View>;
}

const s = StyleSheet.create({
  wrap: { marginVertical: 8, padding: 14, gap: 6, backgroundColor: c.ground, borderRadius: 20 },
  header: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  pair: { flexDirection: 'row', alignItems: 'center' },
  title: { marginLeft: 6, color: c.bone, fontSize: 18, fontWeight: '700' },
  line: { flexDirection: 'row', gap: 6, justifyContent: 'space-between' },
  meta: { color: c.textDim, fontSize: 12, lineHeight: 17 },
  tab: { minHeight: 44, flexShrink: 1, justifyContent: 'center', borderBottomWidth: 2, borderColor: 'transparent' },
  selected: { borderColor: c.viridian },
  mint: { color: c.viridian },
  label: { fontSize: 14, fontWeight: '600', color: c.textDim },
  venue: { flex: 1, alignItems: 'center' },
  chart: { minHeight: 108, width: '100%', justifyContent: 'flex-end', alignItems: 'center', gap: 4 },
  amount: { color: c.bone, fontWeight: '700', fontSize: 17, fontVariant: ['tabular-nums'] },
  bar: { width: '84%', borderTopLeftRadius: 8, borderTopRightRadius: 8, overflow: 'hidden' },
  brand: { flexDirection: 'row', minHeight: 38, gap: 4, alignItems: 'center', maxWidth: '100%' },
  name: { color: c.bone, fontWeight: '600', fontSize: 13, flexShrink: 1 },
});
