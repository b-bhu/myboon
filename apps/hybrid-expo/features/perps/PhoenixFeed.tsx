import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import { useIsFocused } from '@react-navigation/native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { parseTimeline } from '../feed/timeline';
import type { MarketCandle, MarketChartAnnotation, MarketChartViewport } from '../charts/market-chart.types';
import { IconX } from '@tabler/icons-react-native';
import { METEORA_COLORS as c, METEORA_TINTS } from '../meteora/meteora.theme';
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
        imageUrl: null,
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

function date(item: TimelineUpdate) {
  const time = new Date(item.publishedAt);
  const day = time.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return day + ', ' + time.toISOString().slice(11, 16) + ' UTC';
}

function Action({ label, press, secondary }: { label: string; press?: () => void; secondary?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !press }}
      disabled={!press}
      onPress={press}
      hitSlop={4}
      style={{ minHeight: 36, justifyContent: 'center' }}
    >
      <Text style={[s.link, secondary && { color: c.text, fontSize: 12 }, !press && { color: c.textFaint }]}>
        {label}
      </Text>
    </Pressable>
  );
}

type Feed = ReturnType<typeof usePhoenixFeed>;

function ReportRuler({ index, count, choose }: Pick<Feed, 'index' | 'count' | 'choose'>) {
  const height = useRef(1);
  // A longer headline can resize the reader mid-drag. Keep the original touch range until release.
  const gesture = useRef({ top: 0, height: 1 });
  function drag(pageY: number) {
    const y = (pageY - gesture.current.top) / gesture.current.height;
    const fraction = Math.max(0, Math.min(1, (y - 0.06) / 0.88));
    choose(Math.round(fraction * (count - 1)));
  }
  const web =
    Platform.OS === 'web'
      ? {
          role: 'slider' as const,
          'aria-orientation': 'vertical',
          tabIndex: 0 as const,
          onKeyDown(event: React.KeyboardEvent) {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            choose(index + (event.key === 'ArrowDown' ? 1 : -1));
          },
        }
      : {};
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Selected report"
      aria-valuemin={1}
      aria-valuemax={count}
      aria-valuenow={index + 1}
      aria-valuetext={index + 1 + ' of ' + count}
      accessibilityActions={[
        { name: 'increment', label: 'Older' },
        { name: 'decrement', label: 'Newer' },
      ]}
      onAccessibilityAction={({ nativeEvent }) =>
        choose(index + (nativeEvent.actionName === 'increment' ? 1 : -1))
      }
      {...web}
      onLayout={(e) => {
        height.current = e.nativeEvent.layout.height;
      }}
      onStartShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={({ nativeEvent }) => {
        gesture.current = { top: nativeEvent.pageY - nativeEvent.locationY, height: height.current };
        drag(nativeEvent.pageY);
      }}
      onResponderMove={(e) => drag(e.nativeEvent.pageY)}
      style={s.rail}
    >
      {Array.from({ length: count }, (_, i) => (
        <View
          key={i}
          pointerEvents="none"
          style={[
            s.tick,
            { top: count === 1 ? '50%' : `${6 + (88 * i) / (count - 1)}%` },
            i === index && s.active,
          ]}
        />
      ))}
    </View>
  );
}

function FullReport({ report, close }: { report: TimelineUpdate; close: () => void }) {
  const reduceMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  return (
    <Modal transparent visible onRequestClose={close} animationType={reduceMotion ? 'none' : 'slide'}>
      <View style={[s.backdrop, { paddingTop: insets.top }]}>
        <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={close} />
        <View style={[s.sheet, { paddingBottom: Math.max(14, insets.bottom) }]} accessibilityViewIsModal>
          <View style={s.row}>
            <Text style={[s.title, { flex: 1 }]}>{report.entityName} · Feed</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close report"
              onPress={close}
              style={s.close}
            >
              <IconX color={c.text} size={20} />
            </Pressable>
          </View>
          <ScrollView style={{ flexGrow: 0 }}>
            <Animated.View
              entering={reduceMotion ? undefined : FadeIn.duration(160)}
              exiting={reduceMotion ? undefined : FadeOut.duration(120)}
            >
              <Text style={s.meta}>{date(report)}</Text>
              <Text selectable style={[s.title, { marginVertical: 10 }]}>
                {report.headline}
              </Text>
              {report.imageUrl && (
                <Image
                  source={report.imageUrl}
                  transition={reduceMotion ? 0 : 120}
                  style={{ height: 160, borderRadius: 14, marginBottom: 14 }}
                />
              )}
              <Text selectable style={{ color: c.text, fontSize: 15, lineHeight: 23 }}>
                {report.body}
              </Text>
            </Animated.View>
          </ScrollView>
          <Pressable accessibilityRole="button" style={s.returnButton} onPress={close}>
            <Text style={s.link}>Return to chart</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

export function PhoenixReader({ feed }: { feed: Feed }) {
  const { item, index, count, choose, status, retry } = feed;
  const [report, open] = useState<TimelineUpdate | null>(null);
  return (
    <View style={s.reader}>
      {status && (
        <View style={[s.row, { paddingBottom: 6 }]}>
          <Text style={s.meta}>{status}</Text>
          {retry && <Action label="Retry Feed" press={retry} />}
        </View>
      )}
      {item && (
        <>
          <View style={s.row}>
            <Text style={[s.link, { fontSize: 11 }]}>
              Feed · {index + 1} of {count}
            </Text>
            <Text style={s.meta}>{date(item)}</Text>
          </View>
          <Pressable accessibilityRole="button" onPress={() => open(item)} style={s.headlineButton}>
            <Text accessibilityLiveRegion="polite" style={s.headline}>
              {item.headline}
            </Text>
          </Pressable>
          <View style={s.row}>
            <Action label="Read report →" press={() => open(item)} />
            <View style={[s.row, { gap: 14 }]}>
              <Action
                secondary
                label="Older"
                press={index < count - 1 ? () => choose(index + 1) : undefined}
              />
              <Action secondary label="Newer" press={index > 0 ? () => choose(index - 1) : undefined} />
            </View>
          </View>
          <ReportRuler index={index} count={count} choose={choose} />
        </>
      )}
      {report && <FullReport report={report} close={() => open(null)} />}
    </View>
  );
}
const s = StyleSheet.create({
  reader: {
    backgroundColor: c.surfaceRaised,
    paddingLeft: 14,
    paddingRight: 48,
    paddingTop: 12,
    paddingBottom: 6,
    borderColor: c.border,
    borderTopWidth: 1,
    borderBottomWidth: 1,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 5,
  },
  meta: { fontSize: 11, color: c.textDim },
  link: { fontSize: 13, fontWeight: '600', color: c.accent },
  headlineButton: { minHeight: 42, marginVertical: 6, justifyContent: 'center' },
  headline: { fontSize: 15, fontWeight: '600', lineHeight: 20, color: c.text },
  rail: {
    position: 'absolute',
    right: 0,
    top: 8,
    bottom: 8,
    width: 43,
    ...Platform.select({ web: { touchAction: 'none' } }),
  },
  tick: { position: 'absolute', right: 14, height: 2, width: 9, backgroundColor: c.textDim },
  active: { width: 19, height: 3, backgroundColor: c.accent, zIndex: 1 },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: METEORA_TINTS.backdrop },
  sheet: {
    maxHeight: '82%',
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 10,
    backgroundColor: c.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderColor: c.border,
  },
  title: { fontSize: 19, lineHeight: 25, fontWeight: '700', color: c.text },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  returnButton: {
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.accent,
  },
});
