import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { MarketCandle, StoryMarker } from '@myboon/shared/stories';
import type { StorySummary } from '../feed.types';
import { formatMarketPrice, formatSignedPercent, pickDetailMarket } from '../feed-mosaic';
import { fetchStoryMarketCandles, fetchMarkers } from '../stories.api';
import { FEED_TOKENS } from '../feed-design';
import { clusterMarkers, storyRanges } from '../story-markers';
import { SegmentedTabs } from './ui/SegmentedTabs';
import { FeedSectionState } from './feed-section-state';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';

const c = FEED_TOKENS.colors;
export function StoryMarketsSection({ story, marketParam, selected, select, publish, openPost, active }: {
  story: StorySummary; marketParam?: string; selected: StoryMarker | null; select: (marker: StoryMarker | null) => void;
  publish: (markers: StoryMarker[]) => void; openPost: (id: string) => void; active: boolean;
}) {
  const [symbol, setSymbol] = useState(marketParam);
  const market = pickDetailMarket(story.markets, symbol) ?? story.markets[0]!;
  const [range, setRange] = useState(storyRanges[1]!);
  const step = range.hours * 3600000;
  const [candles, setCandles] = useState<MarketCandle[]>([]);
  const [markers, setMarkers] = useState<StoryMarker[]>([]);
  const [failed, fail] = useState(false);
  const [markerError, failMarkers] = useState(false);
  const [retry, reload] = useState(0);
  const [markerRetry, reloadMarkers] = useState(0);
  const [width, setWidth] = useState(0);
  const [now, setNow] = useState(Date.now);
  const cards = useRef<FlatList<StoryMarker>>(null);
  useFocusedAppStateInterval(() => setNow(Date.now()), 60_000);
  const hasPrice = market.price !== null && market.asOf && Math.abs(now - Date.parse(market.asOf)) <= 900000;
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    fail(false);
    if (!hasPrice) { setCandles([]); return; }
    void fetchStoryMarketCandles(market.symbol, { signal: controller.signal, count: range.count + 1, interval: range.interval })
      .then(series => {
        if (controller.signal.aborted) return;
        const closed = series.filter(row => row.timeMs + step <= Date.now()).slice(-range.count);
        if (closed.length < 2 || !closed.every((row, i) => Number.isFinite(row.close) && row.close > 0 &&
          row.timeMs % step === 0 && (i === 0 || row.timeMs > closed[i - 1]!.timeMs)) ||
          Date.now() - closed.at(-1)!.timeMs > step * 2) throw new Error('Missing closes');
        setCandles(closed);
      }).catch(() => { if (!controller.signal.aborted) fail(true); });
    return () => controller.abort();
  }, [active, hasPrice, market.symbol, range, retry, step]);
  useEffect(() => {
    if (!active || !candles.length) return;
    const controller = new AbortController();
    failMarkers(false);
    const from = new Date(candles[0]!.timeMs).toISOString();
    const to = new Date(candles.at(-1)!.timeMs + step).toISOString();
    void fetchMarkers(story.storySlug, market.symbol, from, to, controller.signal).then(items => {
      if (!controller.signal.aborted) { setMarkers(items); publish(items); }
    }).catch(() => { if (!controller.signal.aborted) failMarkers(true); });
    return () => controller.abort();
  }, [active, candles, markerRetry, market.symbol, step, story.storySlug, publish]);

  const clear = () => { setCandles([]); setMarkers([]); publish([]); };
  useEffect(() => {
    if (!selected) return;
    const age = Date.now() - Date.parse(selected.occurredAt);
    if (age <= range.count * step) return;
    const larger = storyRanges.find(value => age <= value.hours * value.count * 3600000);
    if (larger) { clear(); setRange(larger); }
  }, [selected, range, step]);
  const groups = useMemo(() => clusterMarkers(markers, candles, step, width), [markers, candles, step, width]);
  const items = groups.flatMap(group => group.items);
  const index = items.findIndex(item => item.id === selected?.id || (!!selected?.developmentId && item.developmentId === selected.developmentId));
  useEffect(() => {
    if (index >= 0 && width) cards.current?.scrollToOffset({ offset: index * width, animated: false });
  }, [index, width]);
  const low = Math.min(...candles.map(point => point.close)), high = Math.max(...candles.map(point => point.close));
  const x = (i: number) => 18 + (width - 36) * i / (candles.length - 1);
  const y = (i: number) => 114 - 86 * (candles[i]!.close - low) / (high - low || 1);
  const path = candles.map((row, i) => (i && row.timeMs === candles[i-1]!.timeMs + step ? 'L' : 'M') + x(i) + ' ' + y(i)).join(' ');
  return <View style={styles.section}>
    {story.markets.length > 1 ? <SegmentedTabs value={market.symbol}
      options={story.markets.map(row => ({ key: row.symbol, label: row.displaySymbol }))}
      onChange={key => { select(null); clear(); setSymbol(key); }} /> : null}
    <Text style={styles.title}>{market.displayName} · Hyperliquid perpetual</Text>
    {hasPrice ? <>
      <Text style={styles.title}>{formatMarketPrice(market.price!)} {market.change24hPct !== null ? formatSignedPercent(market.change24hPct) + ' · 24h' : ''}</Text>
      <Text style={styles.body}>{market.asOf} · Data by Hyperliquid</Text>
      <SegmentedTabs value={range.label} options={storyRanges.map(({ label }) => ({ label, key: label }))}
        onChange={key => { if (key !== range.label) { select(null); clear(); setRange(storyRanges.find(value => value.label === key)!); } }} />
      <View onLayout={event => setWidth(event.nativeEvent.layout.width)}>
        {failed ? <FeedSectionState title="Price history unavailable" onRetry={() => reload(n => n + 1)} />
          : !candles.length ? <FeedSectionState loading title="Historical prices" /> : width > 0 ? <>
          <Svg width={width} height={140}><Path d={path} stroke={c.up} fill="none" strokeWidth={2} /></Svg>
          {groups.map(({ at, items: cluster }) => {
            const on = cluster.some(item => item.id === items[index]?.id);
            return <Pressable key={at} onPress={() => select(cluster[0]!)} accessibilityRole="button" accessibilityState={{ selected: on }}
              accessibilityLabel={cluster.length + ' developments, ' + cluster[0]!.occurredAt}
              style={[styles.dot, { left: x(at) - 16, top: y(at) - 16 }, on && styles.selected]}>
              <Text style={{ color: cluster.some(item => item.updateId) ? c.accent : c.text }}>{cluster.length > 1 ? cluster.length : cluster[0]?.updateId ? '★' : '•'}</Text>
            </Pressable>;
          })}
          <Text style={styles.body}>{new Date(candles[0]!.timeMs).toISOString().slice(0, 16)} – {new Date(candles.at(-1)!.timeMs + step).toISOString().slice(0, 16)} UTC</Text>
          {index >= 0 ? <>
            <FlatList ref={cards} horizontal pagingEnabled showsHorizontalScrollIndicator={false}
              data={items} keyExtractor={item => item.id}
              onMomentumScrollEnd={event => select(items[Math.round(event.nativeEvent.contentOffset.x / width)] ?? null)}
              renderItem={({ item }) => <View style={{ width, gap: 6, paddingVertical: 12 }}>
                <Text style={styles.body}>{item.occurredAt}</Text>
                <Text style={styles.title}>{item.text}</Text>
                {item.updateId ? <Pressable accessibilityRole="button" onPress={() => openPost(item.updateId!)}><Text style={styles.link}>Open original update</Text></Pressable> : null}
              </View>} />
            <View style={styles.row}>
              <Pressable accessibilityRole="button" disabled={!index} onPress={() => select(items[index-1]!)}>
                <Text style={index ? styles.link : styles.body}>Previous</Text>
              </Pressable>
              <Text style={styles.body}>{index + 1} / {items.length}</Text>
              <Pressable accessibilityRole="button" disabled={index === items.length - 1} onPress={() => select(items[index+1]!)}>
                <Text style={index < items.length - 1 ? styles.link : styles.body}>Next</Text>
              </Pressable>
            </View>
          </> : selected ? <Text style={styles.body}>This entry is outside the available market coverage.</Text> : null}
        </> : null}
      </View>
      {markerError ? <FeedSectionState title="Markers unavailable" onRetry={() => reloadMarkers(n => n + 1)} /> : null}
    </> : <Text style={styles.body}>Price unavailable</Text>}
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: 10, backgroundColor: c.ground, padding: 12, borderRadius: 8 },
  title: { color: c.text, fontSize: 16, fontWeight: '600' },
  body: { color: c.textDim, fontSize: 12, lineHeight: 18 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link: { color: c.accent, fontWeight: '600', paddingVertical: 10 },
  dot: { position: 'absolute', width: 32, height: 32, borderRadius: 16, backgroundColor: c.lift, alignItems: 'center', justifyContent: 'center' },
  selected: { borderColor: c.accent, borderWidth: 2 },
});
