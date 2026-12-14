import { AlertSettings } from './components/feed-notifications';
import { useIsFocused } from '@react-navigation/native';
import { editorialIdentities } from '@myboon/shared/latest-updates';
import type { StoryMarker } from '@myboon/shared/stories';
import { useReading, useReadingKey, useSavedPosts } from './use-timeline';
import { useReducedMotion } from './use-reduced-motion';
import { DestinationRows, UpdateDetail } from './components/update-detail';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FeedSectionState } from './components/feed-section-state';
import { StoryMarketsSection } from './components/StoryMarketsSection';
import { FEED_TOKENS, monoFontFamily } from './feed-design';
import { storyAge, storyCountLabel } from './feed-stories';
import { storyChartTime } from './story-markers';
import { useStoryDetail } from './use-story-detail';
import { mergeTimeline, timelinePage } from './story-timeline';

/**
 * Topic detail. Real story fields fill the header, latest development and
 * timeline. The price section appears only when the story has linked
 * markets. Causal chain and a separate news list are not
 * returned by the API, so they stay off this screen.
 */
export default function StoryScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ slug?: string | string[]; market?: string | string[] }>();
  const slug = Array.isArray(params.slug) ? params.slug[0] : params.slug;
  const marketParam = Array.isArray(params.market) ? params.market[0] : params.market;
  const { detail, loading, error, loadingMore, loadMoreError, loadEarlierMemories, retry, refreshMarkets } = useStoryDetail(slug);
  const story = detail?.story ?? null;
  const now = new Date();
  const focused = useIsFocused();
  const scroll = useRef<ScrollView>(null);
  const [selected, setSelected] = useState<StoryMarker | null>(null);
  const [requestedPage, setRequestedPage] = useState<number | null>(null);
  const timelineY = useRef(0);
  const pendingPage = useRef<number | null>(null);
  const select = useCallback((marker: StoryMarker | null) => {
    pendingPage.current = null;
    setSelected(marker);
    setRequestedPage(null);
  }, []);
  const [markers, publish] = useState<StoryMarker[]>([]);
  const [chartY, setChartY] = useState(0);
  const identity = editorialIdentities.find(item => item.assetKey === story?.storySlug);
  const rows = useMemo(() => mergeTimeline(detail?.events ?? [], markers), [detail?.events, markers]);
  const { page, items, hasEarlier, selectedId } = timelinePage(rows, requestedPage, selected);
  const goToPage = (next: number) => {
    pendingPage.current = next;
    setRequestedPage(next);
  };
  useLayoutEffect(() => {
    // If we need another server page, leave the loading or retry affordance in view until it arrives.
    if (pendingPage.current !== page) return;
    pendingPage.current = null;
    scroll.current?.scrollTo({ y: timelineY.current, animated: false });
  }, [page]);
  const [updateId, openPost] = useState<string | null>(null);
  const storageKey = useReadingKey();
  const [openEvents, setOpenEvents] = useState<Record<string, boolean>>({});

  useEffect(() => {
    openPost(null);
    select(null);
    setOpenEvents({});
  }, [slug, marketParam, select]);

  const share = () => {
    if (!story) return;
    void Share.share({ message: `${story.name}\n${story.latestDevelopment}` });
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.bar}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to Feed" onPress={() => router.back()} style={styles.iconButton}>
          <Text style={styles.backGlyph}>‹</Text>
        </Pressable>
        <Text style={styles.barLabel}>Developing story</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Share topic" onPress={share} style={styles.iconButton}>
          <Text style={styles.shareGlyph}>↑</Text>
        </Pressable>
      </View>
      <ScrollView ref={scroll}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading && !!detail} onRefresh={retry} tintColor={FEED_TOKENS.colors.accent} colors={[FEED_TOKENS.colors.accent]} />}
      >
        {loading && !detail ? (
          <View accessible accessibilityLabel="Loading story" accessibilityState={{ busy: true }} style={styles.skeleton}>
            <View style={[styles.placeholder, { width: '32%' }]} />
            <View style={[styles.placeholder, { width: '56%', height: 28 }]} />
            {marketParam ? <View style={styles.chartPlaceholder}>
              <View style={[styles.placeholder, { width: '44%', height: 22 }]} />
              <View style={styles.skeletonGrid}>
                {[0, 1, 2, 3].map(i => <View key={i} style={styles.guide} />)}
              </View>
              <View style={[styles.placeholder, { width: '28%' }]} />
            </View> : null}
            {[0, 1, 2].map(i => <View key={i} style={styles.storyPlaceholder}>
              <View style={[styles.placeholder, { width: '25%' }]} />
              <View style={styles.placeholder} />
              <View style={[styles.placeholder, { width: '75%' }]} />
            </View>)}
          </View>
        ) : null}
        {error && !detail ? (
          <FeedSectionState title="Story unavailable" text="This story could not be loaded. If you are offline, reconnect and try again." onRetry={retry} />
        ) : null}
        {!story && !loading && !error ? <FeedSectionState title="Story unavailable" text="This story could not be loaded." /> : null}
        {story ? (
          <>
            <View style={styles.intro}>
              <View style={styles.kicker}>
                <Text style={styles.kickerText} numberOfLines={1}>{storyCountLabel(story.eventCount)}</Text>
                <Text style={styles.kickerText} numberOfLines={1}>{storyAge(story.updatedAt, now)}</Text>
              </View>
              <Text accessibilityRole="header" style={styles.title}>{story.name}</Text>
            </View>
            {story.markets.length > 0 ? <View onLayout={event => setChartY(event.nativeEvent.layout.y)}>
              <StoryMarketsSection key={JSON.stringify([story.storySlug, marketParam])} onRetryQuote={refreshMarkets}
                story={story} marketParam={marketParam} selected={selected} select={select}
                publish={publish} openPost={openPost} active={focused} />
            </View> : null}
            <AlertSettings slug={story.storySlug} name={story.name} />
            <DestinationRows post={{ id: story.storySlug, entityName: story.name, entitySlug: story.storySlug }}
              subjectType="story" active={focused} related compare={false} expanded={false} expand={() => {}} pause={() => {}}
              asset={identity ? { ...identity, actions: ['swap', 'spot', 'perps'], chart: null } : undefined} />
            <View style={styles.sectionHead} onLayout={event => { timelineY.current = event.nativeEvent.layout.y; }}>
              <Text accessibilityRole="header" style={styles.sectionTitle}>How we got here</Text>
              {page > 0 ? <Pressable accessibilityRole="button" style={styles.readMoreHit} onPress={() => goToPage(page - 1)}>
                <Text style={styles.readMore}>Show newer</Text>
              </Pressable> : <Text style={styles.kickerText}>Newest first</Text>}
            </View>
            {!rows.length ? <FeedSectionState title="No developments yet" text="New developments will appear here." /> : null}
            <View>
              {items.map((item, index) => (
                <TimelineEntry key={item.id} item={item}
                  last={index === items.length - 1} selected={selectedId === item.id}
                  expanded={!!openEvents[item.id]} openPost={openPost}
                  onToggle={() => setOpenEvents(current => ({ ...current, [item.id]: !current[item.id] }))}
                  onSelect={story.markets.length ? () => {
                    select(item);
                    scroll.current?.scrollTo({ y: chartY, animated: false });
                  } : undefined} />
              ))}
            </View>
            {detail && loadMoreError ? (
              <FeedSectionState
                title="Earlier developments unavailable"
                text="Earlier developments on this timeline could not be loaded."
                onRetry={() => void loadEarlierMemories()}
              />
            ) : null}
            {hasEarlier || detail?.pagination.hasMore ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Load earlier developments"
                onPress={() => {
                  // Page local markers and request at most one more development page per tap.
                  goToPage(page + 1);
                  if (detail?.pagination.hasMore) void loadEarlierMemories();
                }}
                disabled={loadingMore}
                style={styles.loadEarlier}
              >
                <Text style={styles.loadEarlierLabel}>{loadingMore ? 'Loading…' : 'Load earlier'}</Text>
              </Pressable>
            ) : null}
          </>
        ) : null}
      </ScrollView>
      <View style={{ height: insets.bottom }} />
      {updateId ? <OriginalUpdate key={JSON.stringify([storageKey, updateId])} id={updateId}
        storageKey={storageKey} active={focused} onClose={() => openPost(null)} /> : null}
    </View>
  );
}

function OriginalUpdate({ id, storageKey, active, onClose }: {
  id: string; storageKey: string; active: boolean; onClose: () => void;
}) {
  const ids = useMemo(() => [id], [id]);
  const { posts, error, retry } = useSavedPosts(ids, true);
  const { reading, toggle } = useReading(storageKey, active);
  const reduced = useReducedMotion();
  const post = posts?.find(item => item.id === id);
  return <UpdateDetail post={post} now={new Date()} active={active} reduced={reduced} onClose={onClose}
    onRetry={error || posts ? retry : undefined}
    saved={reading?.saved.includes(id)} toggle={reading ? () => toggle(id) : undefined} />;
}

function TimelineEntry({ item, last, selected, expanded, onToggle, onSelect, openPost }: {
  item: StoryMarker; last: boolean; selected: boolean; expanded: boolean;
  onToggle: () => void; onSelect?: () => void; openPost: (id: string) => void;
}) {
  const long = item.text.length > 320;
  const copy = <>
    <Text style={[styles.eventDate, selected && styles.highlight]}>
      {storyChartTime(Date.parse(item.occurredAt))}
    </Text>
    <Text style={styles.eventText} numberOfLines={long && !expanded ? 5 : undefined}>{item.text}</Text>
  </>;
  return <View style={styles.event}>
    {!last ? <View style={styles.thread} /> : null}
    <View style={[styles.dot, selected && styles.dotActive]} />
    <View style={[styles.entry, selected && styles.selected]}>
      {onSelect ? <Pressable accessibilityRole="button" accessibilityState={{ selected }} accessibilityHint="Show on chart"
        style={styles.copy} onPress={onSelect}>{copy}</Pressable> : <View style={styles.copy}>{copy}</View>}
      {long || item.updateId ? <View style={styles.links}>
        {long ? <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={onToggle} style={styles.readMoreHit}>
          <Text style={styles.readMore}>{expanded ? 'Show less' : 'Read more'}</Text>
        </Pressable> : null}
        {item.updateId ? <Pressable accessibilityRole="link" style={styles.readMoreHit} onPress={() => openPost(item.updateId!)}>
          <Text style={styles.readMore}>Open original update</Text>
        </Pressable> : null}
      </View> : null}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: FEED_TOKENS.colors.screen },
  bar: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: FEED_TOKENS.colors.border,
  },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  backGlyph: { color: FEED_TOKENS.colors.text, fontSize: 28, lineHeight: 32 },
  shareGlyph: { color: FEED_TOKENS.colors.text, fontSize: 18, fontWeight: '700' },
  barLabel: {
    flex: 1,
    textAlign: 'center',
    color: FEED_TOKENS.colors.textDim,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24, gap: 12 },
  intro: { gap: 8, marginBottom: 12 },
  skeleton: { gap: 16 },
  placeholder: { height: 12, backgroundColor: FEED_TOKENS.colors.lift, borderRadius: 4 },
  chartPlaceholder: { padding: 16, backgroundColor: FEED_TOKENS.colors.ground, height: 390, borderRadius: 12, justifyContent: 'space-around' },
  skeletonGrid: { height: 156, justifyContent: 'space-between' },
  guide: { height: StyleSheet.hairlineWidth, backgroundColor: FEED_TOKENS.colors.border },
  storyPlaceholder: { gap: 12, padding: 16, backgroundColor: FEED_TOKENS.colors.ground, borderRadius: 8 },
  kicker: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  kickerText: {
    color: FEED_TOKENS.colors.textFaint,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  title: { color: FEED_TOKENS.colors.text, fontSize: 28, lineHeight: 34, fontWeight: '700', letterSpacing: -0.3 },
  latest: { marginTop: 8, gap: 8, backgroundColor: FEED_TOKENS.colors.card },
  latestBody: { color: FEED_TOKENS.colors.textDim, fontSize: 15, lineHeight: 22 },
  sectionHead: { minHeight: 24, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, marginTop: 12 },
  sectionTitle: { color: FEED_TOKENS.colors.text, fontSize: FEED_TOKENS.type.section, lineHeight: 24, fontWeight: '700' },
  event: { paddingLeft: 16, paddingBottom: 10 },
  thread: { position: 'absolute', top: 12, bottom: -12, left: 5, width: 1, backgroundColor: FEED_TOKENS.colors.border },
  dot: { position: 'absolute', top: 9, left: 2, width: 7, height: 7, borderRadius: 4, backgroundColor: FEED_TOKENS.colors.textFaint },
  dotActive: { backgroundColor: FEED_TOKENS.colors.accent },
  entry: { paddingHorizontal: 6, paddingVertical: 4 },
  selected: { backgroundColor: FEED_TOKENS.colors.lift, borderRadius: 8 },
  highlight: { color: FEED_TOKENS.colors.accent },
  copy: { gap: 5, minHeight: 44 },
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 },
  eventDate: {
    color: FEED_TOKENS.colors.textDim,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  eventText: { color: FEED_TOKENS.colors.text, fontSize: 15, lineHeight: 20 },
  readMoreHit: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  readMore: { color: FEED_TOKENS.colors.accent, fontSize: 13, fontWeight: '600' },
  loadEarlier: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  loadEarlierLabel: { color: FEED_TOKENS.colors.accent, fontSize: 15, fontWeight: '600' },
  dock: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: FEED_TOKENS.colors.border, backgroundColor: FEED_TOKENS.colors.screen, gap: 8 },
  action: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: FEED_TOKENS.colors.accent, borderRadius: 6 },
  actionLabel: { color: FEED_TOKENS.colors.accent, fontSize: 15, lineHeight: 20, fontWeight: '600' },
  actionNote: { textAlign: 'center', color: FEED_TOKENS.colors.textFaint, fontFamily: monoFontFamily(), fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' },
});
