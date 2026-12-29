import { MarketCreditScope, MarketCreditSummary } from '@/components/MarketCredit';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Pressable, Text, useWindowDimensions, View, type ViewToken } from 'react-native';
import { useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { TopicMosaic, TopicMosaicSkeleton } from './components/TopicMosaic';
import { FeedSectionState } from './components/feed-section-state';
import { firstVisibleBand, mosaicPages, MOSAIC_PAGE_SIZE, rankedMosaic, restoreMosaicOffset, type MosaicPage, type RankedBand } from './feed-mosaic';
import { dropStaleMarketPrices } from './feed-section-cache';
import { storyKey, useStoryDiscovery } from './use-story-discovery';
import { FEED_TOKENS } from './feed-design';
import type { StorySummary } from './feed.types';

const maintainPosition = { minIndexForVisible: 0, autoscrollToTopThreshold: 0 };
const viewabilityConfig = { itemVisiblePercentThreshold: 1 };
type Group = MosaicPage<StorySummary> | RankedBand;

function mosaicHeight(bands: RankedBand[]) {
  const end = bands.at(-1);
  return end ? end.offset + end.length : 0;
}

export function StoryMosaicList({ active, ranked = false }: { active: boolean; ranked?: boolean }) {
  const previous = useRef<{ bands: RankedBand[]; revision: number; width: number; fontScale: number } | null>(null);
  const scrollY = useRef(0);
  const heights = useRef({ viewport: 0, content: 0 });
  const target = useRef<{ offset: number; required: number } | null>(null);
  const needsMore = useCallback(({ rows, pageEnds }: { rows: StorySummary[]; pageEnds: number[] }) => {
    const old = previous.current;
    if (!old?.bands.length || !heights.current.viewport) return false;
    const replacement = rankedMosaic(rows, old.width, old.fontScale, pageEnds);
    const offset = restoreMosaicOffset(old.bands, replacement, scrollY.current);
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
  const stories = useMemo(() => dropStaleMarketPrices(rows, now.getTime()), [rows, now]);
  const bands = useMemo(() => ranked ? rankedMosaic(stories, width, fontScale, pageEnds) : null,
    [ranked, stories, width, fontScale, pageEnds]);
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
  }, [visible]);
  useLayoutEffect(() => {
    if (!bands) return;
    const old = previous.current;
    previous.current = { bands, revision, width, fontScale };
    if (!old?.bands.length || (revision === old.revision && width === old.width && fontScale === old.fontScale)) return;
    const offset = restoreMosaicOffset(old.bands, bands, target.current?.offset ?? scrollY.current);
    const { viewport } = heights.current;
    target.current = { offset, required: viewport ? Math.min(mosaicHeight(bands), offset + viewport) : 0 };
    applyTarget();
  }, [bands, revision, width, fontScale, applyTarget]);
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
  return <MarketCreditScope>
    {unavailable && rows.length > 0 && <FeedSectionState title="Stories unavailable"
      text="Showing the last loaded stories." onRetry={() => void retry()} />}
    <FlatList<Group> ref={list} data={bands ?? mosaicPages(stories, true)}
    contentContainerStyle={{ paddingHorizontal: ranked ? 16 : 14, paddingBottom: 36 }}
    onLayout={ranked ? event => {
      const { width: nextWidth, height } = event.nativeEvent.layout;
      if (height > 0) heights.current.viewport = height;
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
    } : undefined}
    keyExtractor={item => storyKey(item.items[0]!)}
    maintainVisibleContentPosition={ranked ? undefined : maintainPosition}
    viewabilityConfig={viewabilityConfig} onViewableItemsChanged={onViewableItemsChanged}
    onScrollToIndexFailed={({ index, averageItemLength }) =>
      list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false })}
    renderItem={({ item, index }) => <TopicMosaic
      band={'start' in item ? item : undefined}
      restore={pending ? { key: pending.key, position: offset => {
        // A single-column group can exceed the screen height.
        if (anchor.current !== pending) return;
        anchor.current = null;
        list.current?.scrollToIndex({ index, animated: false, viewOffset: -offset });
      } } : undefined}
      active={active && (!busy || busy === 'more') && index >= viewport.first && index <= viewport.last}
      stories={item.items} now={now} revision={revision} onOpen={story => {
        const key = storyKey(story);
        opened.current = key;
        if (!ranked) anchor.current = { key, revision, rank: rows.findIndex(row => storyKey(row) === key) };
      }} />}
    refreshing={busy === 'refresh' && rows.length > 0} onRefresh={() => void refresh()}
    onScrollBeginDrag={() => {
      mayPage.current = true;
      anchor.current = null;
      target.current = null;
      if (ranked) cancelRestore();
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
    {ranked && <MarketCreditSummary style={{ color: FEED_TOKENS.colors.textDim, fontSize: 12, paddingHorizontal: 16 }} detail="Spot prices" />}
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
    <StoryMosaicList active={focused && foreground} />
  </View>;
}
