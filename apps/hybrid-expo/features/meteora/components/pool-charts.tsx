import type { MeteoraPoolDetail, MeteoraResult, MeteoraVolumeBucket } from '@myboon/shared/meteora';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { currentRead, dailyBars, depthBars } from '../meteora.chart-adapter';
import { meteoraClient } from '../meteora.client';
import type { MeteoraPhaseTwoAdapter } from '../meteora.form';
import { METEORA_SCREEN_MARGIN } from '../meteora.layout';
import { HOUR_MS, quotePrice } from '../meteora.price-day';
import { METEORA_COLORS as c, METEORA_TINTS } from '../meteora.theme';
import { usePoolDepth } from '../use-pool-depth';
import { PoolBars, type Plot } from './pool-bars';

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

const modes = ['Price', 'Liquidity', 'Fees', 'Volume'] as const;
type Mode = typeof modes[number];

export function PoolCharts({ pool, adapter, inverted, refreshKey, children }: {
  pool: MeteoraPoolDetail; adapter: MeteoraPhaseTwoAdapter; inverted: boolean; refreshKey: number; children: ReactNode;
}) {
  const [mode, setMode] = useState<Mode>('Price');
  const depth = usePoolDepth(pool, adapter, mode === 'Liquidity');
  const refreshDepth = depth.retry;
  const firstKey = useRef(refreshKey);
  useEffect(() => {
    if (firstKey.current === refreshKey) return;
    firstKey.current = refreshKey;
    refreshDepth();
  }, [refreshKey, refreshDepth]);

  // Fees and volume share the same response. Retain it during tab changes.
  const hourly = mode === 'Fees' || mode === 'Volume';
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ pool: string; value: MeteoraResult<MeteoraVolumeBucket[]> }>();
  const history = currentRead(pool.address, read);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!hourly) return;
    let cancelled = false;
    setFailed(false);
    const rollover = setTimeout(() => setAttempt(n => n + 1), HOUR_MS - Date.now() % HOUR_MS + 1);
    void meteoraClient.getPoolVolumeHistory(pool.address).then(result => {
      if (!cancelled) setRead({ pool: pool.address, value: result });
    }, () => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; clearTimeout(rollover); };
  }, [pool.address, hourly, attempt, refreshKey]);

  const plot = useMemo<Plot | null>(() => {
    if (mode === 'Price') return null;
    if (mode === 'Liquidity') {
      if (!depth.data) return null;
      const bars = depthBars(depth.data, pool, inverted);
      if (!bars) return null;
      return { ...bars, metric: mode, depth: { base: bars.base, quote: bars.quote },
        labels: bars.prices.map(price => quotePrice(price, bars.quote)) };
    }
    if (!history) return null;
    const bars = dailyBars(history.data, mode);
    if (!bars.observed) return null;
    return { ...bars, metric: mode,
      labels: history.data.map(row => new Date(row.startSec * 1000).toISOString().slice(11, 16)) };
  }, [mode, pool, inverted, depth.data, history]);

  const loading = hourly ? !history && !failed : depth.loading;
  const stale = hourly ? failed || history?.freshness.state === 'stale' : depth.stale;
  const retry = hourly ? () => setAttempt(n => n + 1) : depth.retry;
  const showLiquidity = !!adapter.getPoolDepth;
  return <>
    <View style={s.inset}>
      <PoolTabs options={showLiquidity ? modes : modes.filter(tab => tab !== 'Liquidity')} value={mode} select={setMode} />
    </View>
    <View style={mode === 'Price' ? undefined : { display: 'none' }}>{children}</View>
    {mode !== 'Price' && <View style={s.panel}>
      {loading && !plot && <ActivityIndicator accessibilityLabel={'Loading ' + mode} color={c.accent} />}
      {plot && <PoolBars key={mode + ':' + (plot.depth ? plot.labels[plot.focus] : history?.data[0]?.startSec)} plot={plot} />}
      {!loading && (!plot || stale) && <View style={s.status}>
        <Text accessibilityLiveRegion="polite" style={s.note}>{plot ? 'Showing earlier data' :
          hourly && history && !failed ? 'No hourly observations' : 'Could not load ' + mode.toLowerCase()}</Text>
        <Pressable accessibilityRole="button" hitSlop={8} onPress={retry}>
          <Text style={s.warning}>Retry</Text>
        </Pressable>
      </View>}
    </View>}
  </>;
}

const s = StyleSheet.create({
  tabs: { flexDirection: 'row', marginVertical: 12, padding: 3, borderWidth: 1, borderColor: c.border, borderRadius: 9, backgroundColor: c.surfaceQuiet },
  tab: { flex: 1, minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  selected: { backgroundColor: METEORA_TINTS.selected, borderWidth: 1, borderColor: METEORA_TINTS.selectedBorder },
  active: { color: c.text, fontWeight: '700' },
  note: { fontSize: 12, color: c.textDim },
  warning: { fontSize: 13, paddingVertical: 8, color: c.accent },
  inset: { marginHorizontal: METEORA_SCREEN_MARGIN },
  panel: { marginHorizontal: METEORA_SCREEN_MARGIN, minHeight: 330, justifyContent: 'center' },
  status: { flexDirection: 'row', justifyContent: 'center', gap: 12, alignItems: 'center' },
});
