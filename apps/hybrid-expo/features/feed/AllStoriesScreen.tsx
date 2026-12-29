import { MarketCreditScope, MarketCreditSummary } from '@/components/MarketCredit';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Pressable, Text, View, type ViewToken } from 'react-native';
import { useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { TopicMosaic, TopicMosaicSkeleton } from './components/TopicMosaic';
import { FeedSectionState } from './components/feed-section-state';
import { mosaicPages, MOSAIC_PAGE_SIZE, type MosaicPage } from './feed-mosaic';
import { dropStaleMarketPrices } from './feed-section-cache';
import { storyKey, useStoryDiscovery } from './use-story-discovery';
import { FEED_TOKENS } from './feed-design';
import type { StorySummary } from './feed.types';

const maintainPosition = { minIndexForVisible: 0, autoscrollToTopThreshold: 0 };
const viewabilityConfig = { itemVisiblePercentThreshold: 1 };
type Group = MosaicPage<StorySummary>;

export function StoryMosaicList({ active, ranked = false }: { active: boolean; ranked?: boolean }) {
  const { rows, busy, failed, next, more, refresh, retry, visible, opened, revision } = useStoryDiscovery(active, { ranked });
  const list = useRef<FlatList<Group>>(null);
  const [now, tick] = useState(() => new Date());
  useFocusedAppStateInterval(() => tick(new Date()), 60_000, { enabled: active, runImmediately: true });
  const loading = !!busy;
  const [viewport, setViewport] = useState(visible.current);
  const mayPage = useRef(true);
  const anchor = useRef<{ key: string; rank: number; revision: number } | null>(null);
  const pending = anchor.current && anchor.current.revision !== revision ? anchor.current : null;
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken<Group>[] }) => {
    const first = viewableItems[0]?.index, last = viewableItems.at(-1)?.index;
    if (first == null || last == null) return;
    if (visible.current.first === first && visible.current.last === last) return;
    visible.current = { first, last };
    setViewport(visible.current);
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
    <FlatList ref={list} data={mosaicPages(dropStaleMarketPrices(rows, now.getTime()), true)}
    contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 36 }}
    keyExtractor={item => storyKey(item.items[0]!)}
    maintainVisibleContentPosition={maintainPosition}
    viewabilityConfig={viewabilityConfig} onViewableItemsChanged={onViewableItemsChanged}
    onScrollToIndexFailed={({ index, averageItemLength }) =>
      list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false })}
    renderItem={({ item, index }) => <TopicMosaic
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
        anchor.current = { key, revision, rank: rows.findIndex(row => storyKey(row) === key) };
      }} />}
    refreshing={busy === 'refresh' && rows.length > 0} onRefresh={() => void refresh()}
    onScrollBeginDrag={() => { mayPage.current = true; anchor.current = null; }}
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
