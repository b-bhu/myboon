import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { MeteoraPoolDetail, MeteoraVolumeBucket, MeteoraResult } from '@myboon/shared/meteora';
import { METEORA_SCREEN_MARGIN } from '../meteora.layout';
import { formatUsdCompact } from '@/lib/format';
import { dailyBars, currentRead } from '../meteora.chart-adapter';
import { sampledLiquidity } from '../meteora.liquidity-distribution';
import { meteoraClient } from '../meteora.client';
import type { MeteoraPhaseTwoAdapter } from '../meteora.form';
import { METEORA_COLORS as c, METEORA_TINTS } from '../meteora.theme';
import { poolMetrics, thinPool } from '../meteora.pool-numbers';

export function PoolTabs<T extends string>({ options, value, select }: {
  options: readonly T[]; value: T; select: (value: T) => void;
}) {
  return <View style={s.tabs} accessibilityRole="tablist">
    {options.map(tab => <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected: tab === value }}
      style={[s.tab, tab === value && s.selected]} onPress={() => select(tab)}>
      <Text style={[s.note, tab === value && s.active]}>{tab}</Text>
    </Pressable>)}
  </View>;
}

export function PoolMetrics({ pool }: { pool: MeteoraPoolDetail }) {
  return <>
    {thinPool(pool.tvlUsd) && <Text style={s.warning}>Very little liquidity. Review the pool size before depositing.</Text>}
    <View style={s.grid}>
      {poolMetrics(pool).map(cell => <View key={cell.label} style={s.cell}>
        <Text style={s.note}>{cell.label}</Text><Text style={s.value}>{cell.value}</Text>
      </View>)}
      <Text style={s.note}>Active TVL and 24h volatility are unavailable for this pool.</Text>
    </View>
  </>;
}

const modes = ['Price', 'Liquidity', 'Fees', 'Volume'] as const;
type Mode = typeof modes[number];
type Reading = { bins: Awaited<ReturnType<typeof sampledLiquidity>> }
  | { hours: MeteoraResult<MeteoraVolumeBucket[]> } | 'error';

export function PoolCharts({ pool, adapter, inverted, children }: {
  pool: MeteoraPoolDetail; adapter: MeteoraPhaseTwoAdapter; inverted: boolean; children: ReactNode;
}) {
  const [mode, setMode] = useState<Mode>('Price');
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ pool: string; value: Reading }>();
  const source = mode === 'Volume' ? 'Fees' : mode;
  useEffect(() => {
    if (source === 'Price') return;
    let active = true;
    setRead(undefined);
    function publish(value: Reading) {
      if (active) setRead({ pool: pool.address, value });
    }
    const request = source === 'Liquidity'
      ? sampledLiquidity(pool, adapter, inverted).then(bins => publish({ bins }))
      : meteoraClient.getPoolVolumeHistory(pool.address).then(hours => publish({ hours }));
    void request.catch(() => publish('error'));
    return () => { active = false; };
  }, [pool, adapter, inverted, source, attempt]);

  const result = currentRead(pool.address, read);
  const retry = <Pressable accessibilityRole="button" onPress={() => setAttempt(n => n + 1)}>
    <Text style={s.warning}>Retry</Text>
  </Pressable>;
  function panel() {
    if (mode === 'Price') return null;
    if (result === 'error') return <><Text style={s.note}>Could not load {mode.toLowerCase()}</Text>{retry}</>;
    if (!result || ('bins' in result) !== (mode === 'Liquidity')) return <Text style={s.note}>Loading…</Text>;
    if ('bins' in result) {
      if (!result.bins) return <Text style={s.note}>Liquidity unavailable on this platform</Text>;
      const { heights, active, activeBinId, start, end } = result.bins;
      if (!heights.some(value => value != null)) return <Text style={s.note}>No bin observations</Text>;
      return <>
        <View style={s.row}><Text style={s.total}>{formatUsdCompact(pool.tvlUsd)}</Text><Text style={s.note}>Pool TVL · sampled bins below</Text></View>
        <Bars heights={heights} active={active} />
        <View style={s.row}><Text style={s.note}>{start}</Text><Text style={s.warning}>Active bin · {activeBinId}</Text><Text style={s.note}>{end}</Text></View>
        <Text style={s.note}>Relative liquidity by bin · valued in {pool.tokenY.symbol}</Text>
      </>;
    }
    if (mode === 'Liquidity') return null;
    const { data, freshness } = result.hours;
    const { heights, total, observed, peak } = dailyBars(data, mode);
    const time = (i: number) => new Date((data[0].startSec + 3600 * i) * 1000).toISOString().slice(11, 16);
    return <>
      {freshness.state === 'stale' && <View style={s.row}>
        <Text style={s.note}>Stale · {new Date(Date.parse(freshness.servedAt) - freshness.ageMs).toLocaleString()}</Text>{retry}
      </View>}
      {!observed ? <Text style={s.note}>No {mode.toLowerCase()} observations</Text> : <>
        <View style={s.row}>
          <Text style={s.total}>{total == null ? observed + '/24 hours' : formatUsdCompact(String(total))}</Text>
          <Text style={s.note}>{total == null ? 'Incomplete · gaps marked ×' : 'Last 24 complete hours'}</Text>
        </View>
        <Text style={s.note}>{mode} · hourly USD · peak {formatUsdCompact(String(peak))}</Text>
        <Bars heights={heights} />
        <View style={s.row}>{[0, 12, 24].map(i => <Text key={i} style={s.note}>{time(i)} UTC</Text>)}</View>
      </>}
    </>;
  }
  return <>
    <View style={s.inset}><PoolTabs options={modes} value={mode} select={setMode} /></View>
    <View style={mode === 'Price' ? undefined : { display: 'none' }}>{children}</View>
    {mode !== 'Price' && <View style={s.panel}>{panel()}</View>}
  </>;
}

function Bars({ heights, active }: { heights: readonly (number | null)[]; active?: number }) {
  return <View style={s.plot}>
    {heights.map((height, i) => <View key={i} style={[s.column, active === i && s.marker]}>
      {height == null ? <Text style={s.gap}>×</Text> : <View style={{
        height: Math.max(1, 173 * height), backgroundColor: active === i ? c.accent : c.primary,
      }} />}
    </View>)}
  </View>;
}

const s = StyleSheet.create({
  tabs: { flexDirection: 'row', marginVertical: 12, padding: 3, borderWidth: 1, borderColor: c.border, borderRadius: 9, backgroundColor: c.surfaceQuiet },
  tab: { flex: 1, minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  selected: { backgroundColor: METEORA_TINTS.selected, borderWidth: 1, borderColor: METEORA_TINTS.selectedBorder },
  active: { color: c.text, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 14, paddingVertical: 16, borderColor: c.border, borderTopWidth: 1, borderBottomWidth: 1, marginTop: 12 },
  cell: { width: '50%', gap: 4 },
  value: { fontSize: 15, fontWeight: '700', color: c.text },
  total: { fontSize: 22, fontWeight: '800', color: c.text },
  note: { fontSize: 12, color: c.textDim },
  warning: { fontSize: 13, paddingVertical: 8, color: c.accent },
  inset: { marginHorizontal: METEORA_SCREEN_MARGIN },
  panel: { marginHorizontal: METEORA_SCREEN_MARGIN, minHeight: 260, gap: 8, justifyContent: 'center' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  plot: { height: 174, flexDirection: 'row', gap: 1, borderBottomWidth: 1, borderColor: c.border },
  marker: { backgroundColor: METEORA_TINTS.warning, borderTopWidth: 3, borderColor: c.accent },
  column: { flex: 1, justifyContent: 'flex-end' },
  gap: { fontSize: 9, color: c.textFaint, textAlign: 'center' },
});
