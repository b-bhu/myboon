import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import { useIsFocused } from '@react-navigation/native';
import { useEffect, useMemo, useState } from 'react';
import { AppState, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { parseTimeline } from '../feed/timeline';
import type { MarketCandle, MarketChartAnnotation, MarketChartViewport } from '../charts/market-chart.types';
import { METEORA_COLORS as c } from '../meteora/meteora.theme';
import { nextMarkerPost, reportIndex, groupReports, reports, subject, visibleRange } from './detail';

async function read(query: URLSearchParams, signal: AbortSignal) {
  const response = await fetchWithTimeout(resolveApiBaseUrl() + '/latest-updates/timeline?' + query, {
    signal,
  });
  if (!response.ok) throw Error('Feed unavailable');
  return parseTimeline(await response.json());
}
const empty: TimelineUpdate[] = [];
type Result = { key: string; items: TimelineUpdate[]; failed: boolean };
export function usePhoenixFeed(symbol: string, duration: number, candles: readonly MarketCandle[]) {
  const [shown, toggle] = useState(true);
  const [viewport, setView] = useState<{ duration: number; view: MarketChartViewport } | null>(null);
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => listener.remove();
  }, []);
  const slug = subject(symbol);
  const view = duration === viewport?.duration && candles.length ? viewport.view : null;
  const range = visibleRange(view, duration);
  const from = range?.from,
    to = range?.to;
  const key = JSON.stringify([slug, duration, from, to]);
  const live = view?.atLiveEdge;
  const [result, setResult] = useState<Result | null>(null);
  const [attempt, retry] = useState(0);
  const [selected, select] = useState<string | null>(null);
  useEffect(() => {
    if (!slug || !shown || !active || !focused || from == null || to == null) return;
    const ctrl = new AbortController();
    let timer = setTimeout(load, 220);
    function load() {
      void reports(slug!, from!, to!, ctrl.signal, read)
        .then((items) => {
          if (ctrl.signal.aborted) return;
          setResult({ key, items, failed: false });
          if (live) timer = setTimeout(load, 30000);
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setResult({ key, items: [], failed: true });
        });
    }
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [key, slug, from, to, shown, focused, active, live, attempt]);
  const current = result?.key === key ? result : null;
  const items = current?.items ?? empty;
  const { groups, visible, gap } = useMemo(
    () => groupReports(items, candles, duration),
    [items, candles, duration],
  );
  const index = reportIndex(visible, selected);
  const row = visible[index];
  const id = row?.item.id;
  useEffect(() => {
    if (current && !current.failed && shown) select(id ?? null);
  }, [id, current, shown]);
  const annotations = useMemo(
    () =>
      Array.from(groups, ([time, posts]) => ({
        id: String(time),
        timeMs: time,
        label: posts[0].headline,
        count: posts.length,
        imageUrl: posts[0].imageUrl,
        fallbackText: 'F',
        accessibilityLabel: posts.length + ' reports, ' + posts[0].headline,
      })),
    [groups],
  );
  function choose(i: number) {
    if (visible[i]) select(visible[i].item.id);
  }
  function tap(marker: MarketChartAnnotation | null) {
    if (!marker) return;
    const posts = groups.get(marker.timeMs);
    if (!posts) return;
    select(nextMarkerPost(posts, id).id);
  }
  const status = !slug
    ? 'Feed unavailable for this market'
    : !current
      ? 'Loading Feed…'
      : current.failed
        ? 'Feed unavailable'
        : gap
          ? 'Some reports have no matching candle'
          : !row
            ? 'No reports in view'
            : null;
  return {
    shown,
    toggle,
    setView,
    annotations,
    tap,
    marker: row ? String(row.time) : null,
    index,
    count: visible.length,
    choose,
    item: row?.item,
    status,
    retry: current?.failed
      ? () => {
          setResult(null);
          retry((v) => v + 1);
        }
      : null,
  };
}

const date = (item: TimelineUpdate) =>
  new Date(item.publishedAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
function Action({ label, press }: { label: string; press?: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !press }}
      disabled={!press}
      onPress={press}
      hitSlop={5}
      style={{ paddingVertical: 9 }}
    >
      <Text style={[s.link, !press && { color: c.textFaint }]}>{label}</Text>
    </Pressable>
  );
}

export function PhoenixReader({ feed }: { feed: ReturnType<typeof usePhoenixFeed> }) {
  const { item, index, count, choose, status, retry } = feed;
  const [report, open] = useState<TimelineUpdate | null>(null);
  const [width, measure] = useState(1);
  const reduceMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  function drag(x: number) {
    choose(Math.max(0, Math.min(count - 1, Math.round((x / width) * (count - 1)))));
  }
  return (
    <View style={s.reader}>
      {status && (
        <View style={s.row}>
          <Text style={s.meta}>{status}</Text>
          {retry && <Action label="Retry Feed" press={retry} />}
        </View>
      )}
      {item && (
        <>
          <View style={s.row}>
            <Text style={s.link}>
              Feed · {index + 1} of {count}
            </Text>
            <Text style={s.meta}>{date(item)}</Text>
          </View>
          <Text accessibilityLiveRegion="polite" style={s.headline}>
            {item.headline}
          </Text>
          <View style={s.row}>
            <Action label="Read report →" press={() => open(item)} />
            <View style={[s.row, { gap: 18 }]}>
              <Action label="Older" press={index < count - 1 ? () => choose(index + 1) : undefined} />
              <Action label="Newer" press={index > 0 ? () => choose(index - 1) : undefined} />
            </View>
          </View>
          <View
            accessibilityRole="adjustable"
            accessible
            accessibilityLabel="Selected report"
            accessibilityValue={{ min: 1, max: count, now: index + 1, text: index + 1 + ' of ' + count }}
            accessibilityActions={[
              { name: 'increment', label: 'Older' },
              { name: 'decrement', label: 'Newer' },
            ]}
            onAccessibilityAction={({ nativeEvent }) =>
              choose(index + (nativeEvent.actionName === 'increment' ? 1 : -1))
            }
            onLayout={(e) => measure(e.nativeEvent.layout.width)}
            onStartShouldSetResponder={() => true}
            onResponderTerminationRequest={() => false}
            onResponderGrant={(e) => drag(e.nativeEvent.locationX)}
            onResponderMove={(e) => drag(e.nativeEvent.locationX)}
            style={s.rail}
          >
            <View pointerEvents="none" style={s.line} />
            <View
              pointerEvents="none"
              style={[s.thumb, { left: ((index / Math.max(1, count - 1)) * 100 + '%') as `${number}%` }]}
            />
          </View>
        </>
      )}
      {report && (
        <Modal visible onRequestClose={() => open(null)} animationType={reduceMotion ? 'none' : 'slide'}>
          <ScrollView
            style={{ backgroundColor: c.screen }}
            contentContainerStyle={{
              padding: 20,
              paddingTop: insets.top + 18,
              paddingBottom: insets.bottom + 30,
            }}
          >
            <Action label="← Back to market" press={() => open(null)} />
            <Animated.View
              entering={reduceMotion ? undefined : FadeIn.duration(160)}
              exiting={reduceMotion ? undefined : FadeOut.duration(120)}
            >
              <Text style={s.meta}>
                {report.entityName} · {date(report)}
              </Text>
              <Text selectable style={[s.headline, { fontSize: 22, lineHeight: 29, marginVertical: 18 }]}>
                {report.headline}
              </Text>
              {report.imageUrl && (
                <Image
                  source={report.imageUrl}
                  transition={reduceMotion ? 0 : 120}
                  style={{ height: 160, borderRadius: 14, marginBottom: 14 }}
                />
              )}
              <Text selectable style={{ color: c.text, fontSize: 16, lineHeight: 26 }}>
                {report.body}
              </Text>
            </Animated.View>
          </ScrollView>
        </Modal>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  reader: {
    backgroundColor: c.surface,
    margin: 12,
    marginBottom: 0,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    gap: 5,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 5,
  },
  meta: { fontSize: 12, color: c.textDim },
  link: { fontSize: 13, fontWeight: '700', color: c.accent },
  headline: { fontSize: 16, fontWeight: '700', lineHeight: 21, color: c.text },
  rail: { height: 24, justifyContent: 'center' },
  line: { backgroundColor: c.border, height: 3, borderRadius: 3 },
  thumb: {
    position: 'absolute',
    marginLeft: -6,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: c.accent,
  },
});
