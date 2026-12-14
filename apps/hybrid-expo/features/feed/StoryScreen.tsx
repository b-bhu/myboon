import { AlertSettings } from './components/feed-notifications';
import { useIsFocused } from '@react-navigation/native';
import { editorialIdentities } from '@myboon/shared/latest-updates';
import type { StoryMarker } from '@myboon/shared/stories';
import { DestinationRows } from './components/update-detail';
import { useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FeedSectionState } from './components/feed-section-state';
import { StoryMarketsSection } from './components/StoryMarketsSection';
import { FEED_TOKENS, monoFontFamily } from './feed-design';
import { storyAge, storyCountLabel, timelineEvents, timelineLabel } from './feed-stories';
import { useStoryDetail } from './use-story-detail';
import type { StoryEvent } from './feed.types';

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
  const { detail, loading, error, loadingMore, loadMoreError, loadEarlierMemories, retry } = useStoryDetail(slug);
  const story = detail?.story ?? null;
  const events = detail ? timelineEvents(detail.events) : [];
  const now = new Date();
  const focused = useIsFocused();
  const scroll = useRef<ScrollView>(null);
  const [selected, select] = useState<StoryMarker | null>(null);
  const [markers, publish] = useState<StoryMarker[]>([]);
  const [chartY, setChartY] = useState(0);
  const identity = editorialIdentities.find(item => item.assetKey === story?.storySlug);
  const rows: StoryMarker[] = events.map((event, i) => ({
    id: 'development:' + (event.id ?? i), text: event.text, occurredAt: event.eventAt, developmentId: event.id, kind: 'development',
  }));
  for (const marker of markers) {
    const i = rows.findIndex(item => item.id === marker.id || (marker.developmentId && item.developmentId === marker.developmentId));
    if (i === -1) rows.push(marker);
    else if (marker.updateId) rows[i] = marker;
  }
  rows.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
  const openPost = (updateId: string) => router.push({ pathname: '/feed', params: { updateId } });
  const [openEvents, setOpenEvents] = useState<Record<string, boolean>>({});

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
              <StoryMarketsSection story={story} marketParam={marketParam} selected={selected} select={select}
                publish={publish} openPost={openPost} active={focused} />
            </View> : null}
            <AlertSettings slug={story.storySlug} />
            <DestinationRows post={{ id: story.storySlug, entityName: story.name, entitySlug: story.storySlug }}
              subjectType="story" active={focused} related compare={false} expanded={false} expand={() => {}} pause={() => {}}
              asset={identity ? { ...identity, actions: ['swap', 'spot', 'perps'], chart: null } : undefined} />
            <View style={styles.sectionHead}>
              <Text accessibilityRole="header" style={styles.sectionTitle}>How we got here</Text>
              <Text style={styles.kickerText}>Newest first</Text>
            </View>
            {events.length === 0 ? <FeedSectionState title="No developments yet" text="New developments will appear here." /> : null}
            {rows.map((item, index) => {
              const on = selected?.id === item.id || !!item.developmentId && item.developmentId === selected?.developmentId;
              return <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: on }}
                style={{ backgroundColor: on ? FEED_TOKENS.colors.lift : 'transparent', padding: 8, borderRadius: 8 }}
                onPress={() => {
                  select(item);
                  if (story.markets.length) scroll.current?.scrollTo({ y: chartY, animated: false });
                }}>
                <TimelineEntry event={{ text: item.text, eventAt: item.occurredAt, imageUrl: null, imageKind: null, imageAttribution: null }}
                  latest={index === 0} now={now} expanded={!!openEvents[item.id]}
                  onToggle={() => setOpenEvents(current => ({ ...current, [item.id]: !current[item.id] }))} />
                {item.updateId ? <Pressable accessibilityRole="button" onPress={() => openPost(item.updateId!)}>
                  <Text style={styles.readMore}>Open original update</Text>
                </Pressable> : null}
              </Pressable>;
            })}
            {detail && loadMoreError ? (
              <FeedSectionState
                title="Earlier developments unavailable"
                text="Earlier developments on this timeline could not be loaded."
                onRetry={() => void loadEarlierMemories()}
              />
            ) : null}
            {detail?.pagination.hasMore ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Load earlier developments"
                onPress={() => void loadEarlierMemories()}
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
    </View>
  );
}

function TimelineEntry({
  event,
  latest,
  now,
  expanded,
  onToggle,
}: {
  event: StoryEvent;
  latest: boolean;
  now: Date;
  expanded: boolean;
  onToggle: () => void;
}) {
  const long = event.text.length > 180;
  return (
    <View style={styles.event}>
      <Text style={styles.eventDate}>{timelineLabel(event.eventAt, now, latest)}</Text>
      <Text style={styles.eventText} numberOfLines={expanded || !long ? undefined : 3}>{event.text}</Text>
      {long ? (
        <Pressable accessibilityRole="button" accessibilityLabel={expanded ? 'Show less' : 'Read more'} onPress={onToggle} style={styles.readMoreHit}>
          <Text style={styles.readMore}>{expanded ? 'Show less' : 'Read more'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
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
  sectionHead: { minHeight: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 12 },
  sectionTitle: { color: FEED_TOKENS.colors.text, fontSize: FEED_TOKENS.type.section, lineHeight: 24, fontWeight: '700' },
  event: { borderWidth: 1, borderColor: FEED_TOKENS.colors.border, borderRadius: 8, backgroundColor: FEED_TOKENS.colors.ground, padding: 12, gap: 6 },
  eventDate: {
    color: FEED_TOKENS.colors.textDim,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  eventText: { color: FEED_TOKENS.colors.text, fontSize: 15, lineHeight: 20 },
  readMoreHit: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  readMore: { color: FEED_TOKENS.colors.accent, fontSize: 15, fontWeight: '600' },
  loadEarlier: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  loadEarlierLabel: { color: FEED_TOKENS.colors.accent, fontSize: 15, fontWeight: '600' },
  dock: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: FEED_TOKENS.colors.border, backgroundColor: FEED_TOKENS.colors.screen, gap: 8 },
  action: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: FEED_TOKENS.colors.accent, borderRadius: 6 },
  actionLabel: { color: FEED_TOKENS.colors.accent, fontSize: 15, lineHeight: 20, fontWeight: '600' },
  actionNote: { textAlign: 'center', color: FEED_TOKENS.colors.textFaint, fontFamily: monoFontFamily(), fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' },
});
