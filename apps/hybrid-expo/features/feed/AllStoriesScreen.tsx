import { requestCatalog } from '@/lib/token-catalog-schedule';
import { MarketCreditScope, MarketCreditSummary } from '@/components/MarketCredit';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, AppState, findNodeHandle, FlatList, Pressable, Text, useWindowDimensions, View, type ViewToken } from 'react-native';
import { useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { TopicMosaic, TopicMosaicSkeleton } from './components/TopicMosaic';
import * as feedTrace from './feed-trace';
import { FeedSectionState } from './components/feed-section-state';
import { firstVisibleBand, mosaicPages, MOSAIC_PAGE_SIZE, rankedMosaic, restoreMosaicOffset, type MosaicPage, type RankedBand, type RankedTileMeasurement } from './feed-mosaic';
import { dropStaleMarketPrices } from './feed-section-cache';
import { storyKey, useStoryDiscovery } from './use-story-discovery';
import { useStoryDataPreference } from './use-story-data-preference';
import { FEED_TOKENS } from './feed-design';
import type { StorySummary } from './feed.types';

const maintainPosition = { minIndexForVisible: 0, autoscrollToTopThreshold: 0 };
const viewabilityConfig = { itemVisiblePercentThreshold: 1 };
type Group = MosaicPage<StorySummary> | RankedBand;

function mosaicHeight(bands: RankedBand[]) {
  const end = bands.at(-1);
  return end ? end.offset + end.length : 0;
}

export function StoryMosaicList({ active, ranked = false, traceSelected = active, traceForeground = true }: {
  active: boolean; ranked?: boolean; traceSelected?: boolean; traceForeground?: boolean;
}) {
  const reducedData = useStoryDataPreference(ranked && active);
  const [visibleTiles, setVisibleTiles] = useState<Set<number>>(() => new Set());
  const previous = useRef<{ bands: RankedBand[]; revision: number; width: number; fontScale: number } | null>(null);
  const scrollY = useRef(0);
  const heights = useRef({ viewport: 0, content: 0 });
  const target = useRef<{ offset: number; required: number } | null>(null);
  const selected = useRef<string | undefined>(undefined);
  const returning = useRef(false);
  const returnRefreshStarted = useRef(false);
  const focusKey = useRef<string | undefined>(undefined);
  const [measurements, setMeasurements] = useState(() => new Map<string, RankedTileMeasurement>());
  const currentMeasurements = useRef(measurements);
  useLayoutEffect(() => { currentMeasurements.current = measurements; }, [measurements]);
  const measureTile = useCallback((key: string, measurement: RankedTileMeasurement) => {
    setMeasurements(current => {
      const prior = current.get(key);
      if (prior?.signature === measurement.signature && prior.height === measurement.height) return current;
      const next = new Map(current);
      next.set(key, measurement);
      return next;
    });
  }, []);
  const mountedTiles = useRef(new Map<string, View>());
  const focusMountedTile = useCallback(() => {
    const key = focusKey.current;
    if (!key || target.current) return;
    const node = mountedTiles.current.get(key);
    if (!node) return;
    focusKey.current = undefined;
    const handle = findNodeHandle?.(node);
    if (handle != null && AccessibilityInfo?.setAccessibilityFocus) AccessibilityInfo.setAccessibilityFocus(handle);
    else node.focus?.();
  }, []);
  const registerTile = useCallback((key: string, node: View | null) => {
    if (!node) mountedTiles.current.delete(key);
    else {
      mountedTiles.current.set(key, node);
      if (focusKey.current === key) focusMountedTile();
    }
  }, [focusMountedTile]);
  const needsMore = useCallback(({ rows, pageEnds }: { rows: StorySummary[]; pageEnds: number[] }) => {
    const old = previous.current;
    if (!old?.bands.length || !heights.current.viewport) return false;
    const replacement = rankedMosaic(rows, old.width, old.fontScale, pageEnds, currentMeasurements.current);
    const offset = restoreMosaicOffset(old.bands, replacement, scrollY.current, selected.current);
    return offset + heights.current.viewport > mosaicHeight(replacement);
  }, []);
  const { rows, pageEnds, busy, failed, next, more, refresh, retry, visible, opened, revision, cancelRestore } =
    useStoryDiscovery(active, { ranked, needsMore });
  const list = useRef<FlatList<Group>>(null);
  const [now, tick] = useState(() => new Date());
  useFocusedAppStateInterval(() => tick(new Date()), 60_000, { enabled: active, runImmediately: true });
  const loading = !!busy;
  const { width: screenWidth, fontScale } = useWindowDimensions();
  const [measuredWidth, measure] = useState<number>();
  const width = measuredWidth ?? screenWidth;
  const stories = useMemo(() => ranked ? rows : dropStaleMarketPrices(rows, now.getTime()), [ranked, rows, now]);
  const bands = useMemo(() => ranked ? rankedMosaic(stories, width, fontScale, pageEnds, measurements) : null,
    [ranked, stories, width, fontScale, pageEnds, measurements]);
  // Intersect native tile bounds with the viewport, including the row gutter.
  const updateTiles = useCallback(() => {
    const layout = previous.current;
    if (!layout) return;
    const top = scrollY.current, bottom = top + heights.current.viewport;
    const indices = new Set<number>();
    for (const band of layout.bands) {
      if (bottom <= top || band.offset >= bottom) break;
      if (band.offset + band.length <= top) continue;
      for (const slot of band.placements) {
        const y = band.offset + slot.top;
        if (y < bottom && y + slot.height > top) indices.add(band.start + slot.index);
      }
    }
    setVisibleTiles(old => old.size === indices.size && [...indices].every(i => old.has(i)) ? old : indices);
  }, []);
  // A data commit can precede the native content-size update. Scrolling
  // before the target fits would clamp the offset to the old list's end.
  const applyTarget = useCallback(() => {
    const request = target.current;
    const layout = previous.current;
    if (!request || !layout || heights.current.content < request.required) return;
    target.current = null;
    scrollY.current = request.offset;
    visible.current.first = firstVisibleBand(layout.bands, request.offset)?.start ?? 0;
    list.current?.scrollToOffset({ offset: request.offset, animated: false });
    updateTiles();
    focusMountedTile();
  }, [visible, updateTiles, focusMountedTile]);
  useLayoutEffect(() => {
    if (!ranked || !selected.current) return;
    if (!active) {
      returning.current = true;
      returnRefreshStarted.current = false;
      return;
    }
    if (!returning.current) return;
    // The first active render may still expose a failure from the previous visit.
    if (busy && busy !== 'more') returnRefreshStarted.current = true;
    if (returnRefreshStarted.current && !busy && failed && previous.current?.revision === revision) {
      focusKey.current = selected.current;
      selected.current = undefined;
      returning.current = false;
      returnRefreshStarted.current = false;
      focusMountedTile();
    }
  }, [ranked, active, failed, busy, revision, focusMountedTile]);
  useLayoutEffect(() => {
    if (!bands) return;
    const old = previous.current;
    previous.current = { bands, revision, width, fontScale };
    updateTiles();
    if (!old?.bands.length) return;
    const y = target.current?.offset ?? scrollY.current;
    const sameEdition = revision === old.revision && width === old.width && fontScale === old.fontScale;
    if (sameEdition && old.bands === bands) return;
    const offset = restoreMosaicOffset(old.bands, bands, y, selected.current);
    // A measurement below the anchor or an append needs no scroll correction.
    // A pending target still needs its required native content height updated.
    if (sameEdition && !target.current && offset === y) return;
    if (sameEdition && !target.current && old.bands.every((row, i) =>
      row.offset === bands[i]?.offset && row.length === bands[i]?.length)) return;
    if (returning.current && active && revision !== old.revision) {
      const key = selected.current;
      focusKey.current = key && bands.some(row => row.items.some(item => storyKey(item) === key)) ? key : undefined;
      selected.current = undefined;
      returning.current = false;
      returnRefreshStarted.current = false;
    }
    const { viewport } = heights.current;
    target.current = { offset, required: viewport ? Math.min(mosaicHeight(bands), offset + viewport) : 0 };
    applyTarget();
  }, [bands, revision, width, fontScale, active, applyTarget, updateTiles]);
  const [viewport, setViewport] = useState({ ...visible.current });
  const mayPage = useRef(true);
  const anchor = useRef<{ key: string; rank: number; revision: number } | null>(null);
  const pending = anchor.current && anchor.current.revision !== revision ? anchor.current : null;
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken<Group>[] }) => {
    const first = viewableItems[0]?.index, last = viewableItems.at(-1)?.index;
    if (first == null || last == null) return;
    const a = viewableItems[0]!.item, b = viewableItems.at(-1)!.item;
    visible.current = 'start' in a && 'start' in b
      ? { first: a.start, last: b.start + b.items.length - 1 } : { first, last };
    setViewport(current => current.first === first && current.last === last ? current : { first, last });
  }).current;

  // The native list holds the pixel offset for an unchanged group. If an
  // opened entity moved, bring its new group into view after the data swap.
  useLayoutEffect(() => {
    if (!pending) return;
    const { key, rank } = pending;
    const index = rows.findIndex(row => storyKey(row) === key);
    if (index < 0 || rank === index) anchor.current = null;
    else list.current?.scrollToIndex({ index: Math.floor(index / MOSAIC_PAGE_SIZE), animated: false, viewPosition: 0.5 });
  }, [pending, rows]);

  const unavailable = ranked && failed === 'head';
  const terminal = !!failed || (!loading && !next && !stories.length && revision > 0);
  useEffect(() => {
    if (traceSelected && (terminal || (stories.length && visibleTiles.size))) requestCatalog();
  }, [traceSelected, terminal, stories.length, visibleTiles.size]);
  feedTrace?.useFeedTraceVisit?.({
    route: 'stories', selected: traceSelected, foreground: traceForeground, loading, failed: !!failed,
    empty: !loading && !failed && !next && !stories.length && revision > 0,
    tappableTiles: ranked ? (stories.length ? visibleTiles.size : 0) : stories.length,
  });
  return <MarketCreditScope>
    {unavailable && rows.length > 0 && <FeedSectionState title="Stories unavailable"
      text="Showing the last loaded stories." onRetry={() => void retry()} />}
    <FlatList<Group> ref={list} data={bands ?? mosaicPages(stories, true)}
    contentContainerStyle={{ paddingHorizontal: ranked ? 16 : 14, paddingBottom: 36 }}
    onLayout={ranked ? event => {
      const { width: nextWidth, height } = event.nativeEvent.layout;
      if (Number.isFinite(height)) heights.current.viewport = height;
      updateTiles();
      if (nextWidth > 0) measure(nextWidth);
    } : undefined}
    onContentSizeChange={ranked ? (_, height) => {
      heights.current.content = height;
      applyTarget();
    } : undefined}
    getItemLayout={bands ? (_, index) => ({
      index, length: bands[index]!.length, offset: bands[index]!.offset,
    }) : undefined}
    scrollEventThrottle={16}
    onScroll={bands ? event => {
      if (!active) return;
      scrollY.current = Math.max(0, event.nativeEvent.contentOffset.y);
      visible.current.first = firstVisibleBand(bands, scrollY.current)?.start ?? 0;
      updateTiles();
    } : undefined}
    keyExtractor={item => storyKey(item.items[0]!)}
    maintainVisibleContentPosition={ranked ? undefined : maintainPosition}
    viewabilityConfig={viewabilityConfig} onViewableItemsChanged={onViewableItemsChanged}
    onScrollToIndexFailed={({ index, averageItemLength }) =>
      list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false })}
    renderItem={({ item, index }) => <TopicMosaic
      band={'start' in item ? item : undefined}
      registerTile={ranked ? registerTile : undefined}
      measureTile={ranked ? measureTile : undefined}
      restore={pending ? { key: pending.key, position: offset => {
        // A single-column group can exceed the screen height.
        if (anchor.current !== pending) return;
        anchor.current = null;
        list.current?.scrollToIndex({ index, animated: false, viewOffset: -offset });
      } } : undefined}
      active={active && (!busy || busy === 'more') &&
        (ranked ? !reducedData : index >= viewport.first && index <= viewport.last)}
      visibleTiles={ranked ? visibleTiles : undefined}
      fontScale={fontScale}
      stories={item.items} now={now} revision={revision} onOpen={story => {
        const key = storyKey(story);
        opened.current = key;
        if (ranked) {
          selected.current = key;
          focusKey.current = undefined;
          returning.current = false;
          returnRefreshStarted.current = false;
          const band = bands && firstVisibleBand(bands, scrollY.current);
          const companion = band?.items.findIndex(item => storyKey(item) === key) ?? -1;
          if (band && companion >= 0) visible.current.first = band.start + companion;
        } else anchor.current = { key, revision, rank: rows.findIndex(row => storyKey(row) === key) };
      }} />}
    refreshing={busy === 'refresh' && rows.length > 0} onRefresh={() => void refresh()}
    onScrollBeginDrag={() => {
      mayPage.current = true;
      anchor.current = null;
      target.current = null;
      if (ranked) {
        selected.current = undefined;
        focusKey.current = undefined;
        returning.current = false;
        returnRefreshStarted.current = false;
        cancelRestore();
      }
    }}
    onEndReachedThreshold={0.7} onEndReached={() => {
      if (active && mayPage.current && next && !loading && !failed) {
        mayPage.current = false;
        void more();
      }
    }}
    ListHeaderComponent={!ranked && (loading || rows.length) ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
      <Text accessibilityRole="header" style={{ color: FEED_TOKENS.colors.text, fontSize: FEED_TOKENS.type.section, fontWeight: '700' }}>Developing stories</Text>
      <Text style={{ color: FEED_TOKENS.colors.textDim, fontSize: FEED_TOKENS.type.caption }}>Related markets · 24h</Text>
      <MarketCreditSummary style={{ color: FEED_TOKENS.colors.textDim, fontSize: 12, width: '100%' }} detail="Spot prices" />
    </View> : null}
    ListEmptyComponent={loading ? <TopicMosaicSkeleton />
      : unavailable ? <View style={{ alignItems: 'center', marginTop: 64 }} accessibilityLiveRegion="polite">
        <Text style={{ color: FEED_TOKENS.colors.text, fontSize: FEED_TOKENS.type.cardTitle, fontWeight: '700' }}>Stories unavailable</Text>
        <Pressable accessibilityRole="button" onPress={() => void retry()}
          style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: FEED_TOKENS.colors.accent, fontSize: FEED_TOKENS.type.secondary, fontWeight: '600' }}>Try again</Text>
        </Pressable>
      </View>
      : !failed && !next ? <FeedSectionState title={ranked ? 'No stories yet' : 'No developing stories'} /> : null}
    ListFooterComponent={unavailable ? null : failed ? <FeedSectionState
      title={failed === 'expired' ? 'Story list changed' : failed === 'tail' ? 'More stories unavailable' : 'Stories unavailable'}
      text={failed === 'expired' ? 'Refresh to continue from the latest stories.' : rows.length ? 'Showing the last loaded stories.' : undefined}
      onRetry={() => void retry()} />
      : busy === 'more' ? <ActivityIndicator accessibilityLabel="Loading more stories" color={FEED_TOKENS.colors.accent} />
      : next && !loading ? <Pressable accessibilityRole="button" onPress={() => void more()}
        style={{ alignItems: 'center', justifyContent: 'center', minHeight: 48 }}>
        <Text style={{ color: FEED_TOKENS.colors.accent, fontSize: FEED_TOKENS.type.secondary }}>More stories</Text>
      </Pressable> : null}
  />
  </MarketCreditScope>;
}

export default function AllStoriesScreen() {
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => listener.remove();
  }, []);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom, backgroundColor: FEED_TOKENS.colors.screen }}>
    <Pressable accessibilityLabel="Back to Feed" accessibilityRole="button" onPress={() => router.back()} style={{ padding: 16 }}>
      <Text style={{ fontSize: 20, color: FEED_TOKENS.colors.text }}>‹  Developing stories</Text>
    </Pressable>
    <StoryMosaicList active={focused && foreground} traceSelected={focused} traceForeground={foreground} />
  </View>;
}
