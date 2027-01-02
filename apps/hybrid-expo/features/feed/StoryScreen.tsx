import type { ReaderCharts } from './story-chart-cache';
import { readingAlert } from './alerts';
import { AlertSettings } from './components/feed-notifications';
import { useIsFocused } from '@react-navigation/native';
import { TokenIcon } from '@/components/TokenIcon';
import { useStoryDays } from './use-story-days';
import { approach, chartHeight, pinnedHeight, readerMotion, StoryDay } from './components/StoryDay';
import { formatMarketPrice, pickDetailMarket } from './feed-mosaic';
import { storyActionAsset } from './story-action';
import type { StoryMarker } from '@myboon/shared/stories';
import { useReading, useReadingKey, useSavedPosts } from './use-timeline';
import { useReducedMotion } from './use-reduced-motion';
import { UpdateDetail } from './components/update-detail';
import { StoryDestinations } from './components/latest-destinations';
import { StoryActionFooter } from './components/story-action-footer';
import { StoryReports } from './components/story-reports';
import { StoryAssetStatus, StoryAssetTabs, StoryAssociation, useStoryAssets } from './components/story-assets';
import { isFeedV5Enabled } from './feed-home';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, Modal, Pressable, useWindowDimensions, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FeedSectionState } from './components/feed-section-state';
import { StoryMarketsSection } from './components/StoryMarketsSection';
import { FEED_TOKENS, monoFontFamily } from './feed-design';
import { storyAge, storyCountLabel } from './feed-stories';
import { storyChartTime } from './story-markers';
import { useStoryDetail } from './use-story-detail';
import * as feedTrace from './feed-trace';
import { mergeTimeline, timelinePage, timelinePageSize } from './story-timeline';

export default function StoryScreen() {
  const params = useLocalSearchParams<{ slug?: string | string[]; market?: string | string[]; itemId?: string | string[] }>();
  const slug = Array.isArray(params.slug) ? params.slug[0] : params.slug;
  const marketParam = Array.isArray(params.market) ? params.market[0] : params.market;
  const feedV5 = isFeedV5Enabled();
  const storageKey = useReadingKey();
  const itemId = Array.isArray(params.itemId) ? '' : params.itemId;
  return <StoryReader key={JSON.stringify([slug, marketParam, feedV5 && itemId, feedV5 && storageKey])}
    slug={slug} marketParam={marketParam} feedV5={feedV5} itemId={itemId} storageKey={storageKey} />;
}

function StoryReader({ slug, marketParam, feedV5, itemId, storageKey }: {
  slug?: string; marketParam?: string; feedV5: boolean; itemId?: string; storageKey: string;
}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const reader = useStoryDetail(slug, feedV5 ? { itemId } : undefined);
  const { detail, loading, error, loadingMore, loadMoreError, loadEarlierMemories, retry, refreshMarkets,
    refreshing, refreshError, refreshRevision, unavailable } = reader;
  const story = detail?.story ?? null;
  const [symbol, setSymbol] = useState(marketParam);
  const storyAssets = useStoryAssets(feedV5 ? story : null, marketParam, reader.selectedEvent?.itemId);
  const { actionContext } = storyAssets;
  const market = feedV5 ? storyAssets.market : story && pickDetailMarket(story.markets, symbol);
  const asset = feedV5 ? undefined : storyActionAsset(market);
  const now = new Date();
  const focused = useIsFocused();
  useEffect(() => readingAlert('story', focused ? story?.storySlug : undefined), [focused, story?.storySlug]);
  // Returning from an external document must not restore a stale edition.
  useEffect(() => {
    if (!feedV5 || !focused || !story?.storySlug) return;
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void retry(); });
    return () => subscription.remove();
  }, [feedV5, focused, story?.storySlug, retry]);
  const scroll = useRef<ScrollView>(null);
  const [selected, setSelected] = useState<StoryMarker | null>(null);
  const [requestedPage, setRequestedPage] = useState<number | null>(null);
  const timelineY = useRef(0);
  const entriesY = useRef(0);
  const positions = useRef(new Map<string, number>());
  const jumpTo = useRef<string | null>(null);
  const pendingPage = useRef<number | null>(null);
  const select = useCallback((marker: StoryMarker | null) => {
    pendingPage.current = null;
    jumpTo.current = null;
    setSelected(marker);
    setRequestedPage(null);
  }, []);
  const [markers, publish] = useState<StoryMarker[]>([]);
  const [evidence, setEvidence] = useState<{ id?: string }>();
  const [chartY, setChartY] = useState(0);
  const rows = useMemo(() => feedV5 ? [] : mergeTimeline(detail?.events ?? [], markers), [feedV5, detail?.events, markers]);
  const { page, items, hasEarlier, selectedId } = timelinePage(rows, requestedPage, selected);
  function scrollToSelection() {
    if (!jumpTo.current) return;
    const offset = positions.current.get(jumpTo.current);
    if (offset === undefined) return;
    jumpTo.current = null;
    scroll.current?.scrollTo({ y: Math.max(0, entriesY.current + offset - 12), animated: false });
  }
  const goToPage = (next: number) => {
    jumpTo.current = null;
    pendingPage.current = next;
    setRequestedPage(next);
  };
  useLayoutEffect(() => {
    positions.current.clear();
    // If we need another server page, leave the loading or retry affordance in view until it arrives.
    if (pendingPage.current !== page) return;
    pendingPage.current = null;
    scroll.current?.scrollTo({ y: timelineY.current, animated: false });
  }, [page]);
  const [updateId, openPost] = useState<string | null>(null);
  const [openEvents, setOpenEvents] = useState<Record<string, boolean>>({});
  const [traceForeground, setTraceForeground] = useState(() =>
    AppState?.currentState !== 'background' && AppState?.currentState !== 'inactive');
  useEffect(() => {
    if (!feedTrace?.feedTraceEnabled?.()) return;
    const listener = AppState?.addEventListener?.('change', state => setTraceForeground(state === 'active'));
    return () => listener?.remove();
  }, []);
  const readableReports = feedV5
    ? (reader.selectedEvent?.report?.summary || reader.selectedEvent?.text ? 1 : 0)
    : items.filter(item => !!item.text).length;
  feedTrace?.useFeedTraceVisit?.({
    route: 'detail', selected: focused && !updateId, foreground: traceForeground,
    loading: loading && !detail, failed: !!error && !detail && !unavailable,
    empty: !!unavailable || (!loading && !error && (!story || !detail?.events.length) && !readableReports),
    readableReports: story && !unavailable ? readableReports : 0,
  });

  useEffect(() => {
    if (story?.storySlug) return;
    openPost(null);
    select(null);
    setOpenEvents({});
    publish([]);
  }, [story?.storySlug, select]);

  // V4 follows the ranked market. V5 keeps a displaced selection unavailable.
  useLayoutEffect(() => {
    if (feedV5 || !story || market?.symbol === symbol) return;
    setSymbol(market?.symbol);
    if (symbol) select(null);
  }, [feedV5, story, symbol, market?.symbol, select]);

  const share = () => {
    if (!story) return;
    void Share.share({ message: `${story.name}\n${story.latestDevelopment}` });
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.bar}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to Feed" onPress={() => {
          if (router.canGoBack()) router.back();
          else router.replace({ pathname: '/feed', params: { tab: 'Stories' } });
        }} style={styles.iconButton}>
          <Text style={styles.backGlyph}>‹</Text>
        </Pressable>
        {feedV5 && story && detail?.events.length ? <Pressable accessibilityRole="button"
          accessibilityLabel="Open story reports and evidence" style={styles.reports}
          onPress={() => setEvidence({ id: reader.selectedEvent?.itemId ?? reader.selectedEvent?.id })}>
          <Text style={styles.readMore}>Reports</Text>
        </Pressable> : <Text style={styles.barLabel}>{feedV5 ? 'Story' : 'Developing story'}</Text>}
        <Pressable accessibilityRole="button" accessibilityLabel="Share topic" disabled={!story} onPress={share} style={styles.iconButton}>
          <Text style={styles.shareGlyph}>↑</Text>
        </Pressable>
      </View>
      {feedV5 && story && detail && !unavailable ? <StoryEdition reader={reader} assets={storyAssets} active={focused}
        onEvidence={id => setEvidence({ id })} /> : <ScrollView ref={scroll}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={retry} tintColor={FEED_TOKENS.colors.accent} colors={[FEED_TOKENS.colors.accent]} />}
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
        {unavailable ? <>
          <FeedSectionState title="This update is unavailable" />
          <Pressable accessibilityRole="button" accessibilityLabel="Open Stories" style={styles.loadEarlier}
            onPress={() => router.replace({ pathname: '/feed', params: { tab: 'Stories' } })}>
            <Text style={styles.loadEarlierLabel}>Open Stories</Text>
          </Pressable>
        </> : error && !detail ? (
          <FeedSectionState title="Story unavailable" text="This story could not be loaded. If you are offline, reconnect and try again." onRetry={retry} />
        ) : null}
        {!story && !loading && !error ? <FeedSectionState title="Story unavailable" text="This story could not be loaded." /> : null}
        {story && !feedV5 ? (
          <>
            <View style={styles.intro}>
              <View style={styles.kicker}>
                <Text style={styles.kickerText} numberOfLines={1}>{storyCountLabel(story.eventCount)}</Text>
                <Text style={styles.kickerText} numberOfLines={1}>{storyAge(story.updatedAt, now)}</Text>
              </View>
              <Text accessibilityRole="header" style={styles.title}>{story.name}</Text>
            </View>
            {refreshError ? <FeedSectionState title="Couldn’t refresh this story" text="Showing the last loaded updates." onRetry={retry} /> : null}
            {market ? <View onLayout={event => setChartY(event.nativeEvent.layout.y)}>
              <StoryMarketsSection onRetryQuote={refreshMarkets} refreshRevision={refreshRevision}
                story={story} market={market} onMarketChange={setSymbol} selected={selected} select={select}
                publish={publish} openPost={openPost} active={focused && !updateId} />
              {selectedId ? <Pressable accessibilityRole="button" accessibilityLabel="View selected update in timeline" style={styles.readMoreHit} onPress={() => {
                jumpTo.current = selectedId;
                pendingPage.current = null;
                setRequestedPage(null);
                scrollToSelection();
              }}><Text style={styles.readMore}>View in timeline ↓</Text></Pressable> : null}
            </View> : null}
            <StoryDestinations slug={story.storySlug} name={story.name} asset={asset} active={focused && !updateId} />
            <AlertSettings slug={story.storySlug} name={story.name} />
            <View style={styles.sectionHead} onLayout={event => { timelineY.current = event.nativeEvent.layout.y; }}>
              <Text accessibilityRole="header" style={styles.sectionTitle}>Story timeline</Text>
              {page > 0 ? <Pressable accessibilityRole="button" style={styles.readMoreHit} onPress={() => goToPage(page - 1)}>
                <Text style={styles.readMore}>Show newer</Text>
              </Pressable> : <Text style={styles.kickerText}>Newest first</Text>}
            </View>
            {!rows.length ? <FeedSectionState title="No developments yet" text="New developments will appear here." /> : null}
            <View key={page} onLayout={event => { entriesY.current = event.nativeEvent.layout.y; }}>
              {items.map((item, index) => (
                <TimelineEntry key={item.id} item={item}
                  onPosition={y => {
                    positions.current.set(item.id, y);
                    if (jumpTo.current === item.id) scrollToSelection();
                  }}
                  last={index === items.length - 1} selected={selectedId === item.id}
                  expanded={!!openEvents[item.id]} openPost={openPost}
                  onToggle={() => setOpenEvents(current => ({ ...current, [item.id]: !current[item.id] }))}
                  onSelect={market ? () => {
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
            {hasEarlier || (detail?.pagination.hasMore && !loadMoreError) ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Load earlier developments"
                onPress={() => {
                  // Chart markers can be ahead of the full development text.
                  // Fetch at most one unread page, never refetch a page on the way back.
                  goToPage(page + 1);
                  if (detail?.pagination.hasMore && (!hasEarlier || detail.events.length < (page + 2) * timelinePageSize))
                    void loadEarlierMemories();
                }}
                disabled={loadingMore || refreshing}
                style={styles.loadEarlier}
              >
                <Text style={styles.loadEarlierLabel}>{loadingMore ? 'Loading…' : 'Load earlier'}</Text>
              </Pressable>
            ) : null}
          </>
        ) : null}
      </ScrollView>}
      {feedV5 && detail && evidence ? <Evidence reader={reader} assets={storyAssets}
        itemId={evidence.id} onClose={() => setEvidence(undefined)} /> : null}
      {feedV5 && story && !unavailable ? <StoryActionFooter slug={story.storySlug} entityId={story.entityId ?? ''}
        active={focused && !updateId && !evidence} context={actionContext} itemId={reader.selectedEvent?.itemId}
        revision={reader.selectionRevision}><StoryAssetTabs selection={storyAssets} /></StoryActionFooter> : null}
      <View style={{ height: insets.bottom }} />
      {story && updateId ? <OriginalUpdate key={JSON.stringify([storageKey, updateId])} id={updateId} storySlug={story.storySlug}
        storageKey={storageKey} active={focused} onClose={() => openPost(null)} /> : null}
    </View>
  );
}

type EditionProps = {
  reader: ReturnType<typeof useStoryDetail>;
  assets: ReturnType<typeof useStoryAssets>;
  active: boolean;
  onEvidence: (id?: string) => void;
};

function StoryEdition({ reader, assets, active, onEvidence }: EditionProps) {
  const { story, events, pagination, detachedId } = reader.detail!;
  const { selectedEvent: event, refreshRevision, refreshing, retry, refreshMarkets } = reader;
  const { market, actionContext } = assets;
  const { width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [readerCharts] = useState<ReaderCharts>(() => ({ windows: new Map() }));
  const { days, reachedStart } = useStoryDays(events, event, detachedId, active);
  const moreDays = !reachedStart && pagination.hasMore && pagination.nextOffset != null;
  const y = useRef(new Animated.Value(0)).current;
  const [chartTop, setChartTop] = useState(approach);
  // Keep the text at the same offset when a related instrument has no
  // quote. Its unavailable state scrolls away so days can pin at the top.
  const slot = assets.hasChart;
  const dayStart = chartTop + (slot && !market ? pinnedHeight(reduced) : 0);
  const motion = useMemo(() => readerMotion(y, chartTop, reduced), [y, chartTop, reduced]);
  const scroll = useMemo(() => Animated.event([{ nativeEvent: { contentOffset: { y } } }],
    { useNativeDriver: true }), [y]);

  const original = event?.sources?.find(source => source.kind === 'original' && source.itemId === event.itemId);
  const date = Date.parse(original?.publishedAt ?? event?.eventAt ?? story.updatedAt);
  // Legacy responses provide a paragraph only. Never enlarge it into a
  // headline, including when the API copied that paragraph into originalTitle.
  const summary = event?.report?.summary || event?.text || story.latestDevelopment;
  const title = event?.report?.headline || event?.originalTitle;
  const headline = title && title !== summary && title !== story.name ? title : null;
  const primary = assets.current.findIndex(link => link.role === 'primary');
  const icon = assets.icons[primary];
  const spot = market?.symbol.startsWith('coin:') ?? false;
  const expires = Date.parse(market?.asOf ?? '') + (spot ? 300_000 : 900_000);
  const [, recheck] = useState(0);
  useEffect(() => {
    if (!active || !(expires > Date.now())) return;
    const timer = setTimeout(() => recheck(n => n + 1), expires - Date.now() + 1);
    return () => clearTimeout(timer);
  }, [active, expires]);
  const fresh = market?.price != null && expires > Date.now();
  const base = assets.current[primary];
  return <Animated.ScrollView style={styles.edition} showsVerticalScrollIndicator={false}
    onScroll={scroll} scrollEventThrottle={16} removeClippedSubviews={false}
    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={retry}
      tintColor={FEED_TOKENS.colors.accent} colors={[FEED_TOKENS.colors.accent]} />}
    contentContainerStyle={styles.readerContent}>
    <View style={slot && { minHeight: approach }} onLayout={e => setChartTop(e.nativeEvent.layout.height)}>
      <View style={styles.entity}>
        <TokenIcon identity={icon} letter={base?.symbol ?? story.name} size={36} />
        <View style={styles.entityName}>
          <Text style={styles.name}>{story.name}</Text>
          {Number.isFinite(date) ? <Text style={styles.date}>{new Date(date).toLocaleDateString('en-GB',
            { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}</Text> : null}
        </View>
        {slot ? <View style={styles.quote}>
          {market ? <>
            {fresh ? <Text style={[styles.price, { fontSize: Math.min(30, width * .072) }]}
              adjustsFontSizeToFit numberOfLines={1} accessibilityLabel={market.displaySymbol + ' $' + formatMarketPrice(market.price!)}>
              ${formatMarketPrice(market.price!)}
            </Text> : <Pressable onPress={() => refreshMarkets(spot)} accessibilityRole="button"
              accessibilityLabel="Price unavailable. Retry price" style={styles.iconButtonWide}>
              <Text style={styles.readMore}>Retry price</Text>
            </Pressable>}
            {assets.selected?.role === 'secondary' ? <Text style={styles.date}>{market.displaySymbol}</Text> : null}
          </> : null}
        </View> : null}
      </View>
      {headline ? <Text accessibilityRole="header" style={[styles.headline,
        { fontSize: Math.max(29, Math.min(headline.length > 48 ? 30 : 43, width * .107)) }]}>{headline}</Text> : null}
      {summary && summary !== story.name ? <Text style={styles.lead}>{summary}</Text> : null}
      {reader.refreshError ? <FeedSectionState title="Couldn’t refresh this story" text="Showing the last loaded updates." onRetry={retry} /> : null}
      {!slot ? <StoryAssetStatus selection={assets} onRetry={refreshing ? undefined : retry} /> : null}
    </View>
    {market ? <Animated.View style={[styles.pinned, { transform: [{ translateY: motion.stick }, { scaleY: motion.scale }] }]}>
      <StoryMarketsSection key={assets.selectionKey} readerCharts={readerCharts} readerMode onRetryQuote={refreshMarkets} refreshRevision={refreshRevision}
        reports={{ entityId: story.entityId, events, selected: event,
          instrument: actionContext && { assetId: actionContext.link.assetId,
            provider: actionContext.link.instrument.provider, instrumentId: actionContext.link.instrument.instrumentId },
          selectionRevision: reader.selectionRevision, hasMore: pagination.hasMore, detachedId,
          open: (id, time, signal) => reader.openMarker(id, time, signal, () => onEvidence(id)) }}
        story={story} market={market} onMarketChange={() => {}} selected={null} select={() => {}}
        publish={ignoreMarkers} openPost={() => {}} active={active} />
    </Animated.View> : slot ? <View style={{ height: chartHeight, justifyContent: 'center' }}>
      <StoryAssetStatus selection={assets} onRetry={refreshing ? undefined : retry} />
    </View> : null}
    <Animated.View style={slot ? { transform: [{ translateY: motion.lift }] } : undefined}>
      {days.map(item => <StoryDay key={item.day} item={item} y={y} start={dayStart} />)}
      {moreDays && (reader.loadingMore ? <FeedSectionState title="Loading earlier updates" loading />
        : reader.loadMoreError ? <FeedSectionState title="Earlier updates unavailable" onRetry={reader.loadEarlierMemories} />
        : <Pressable accessibilityRole="button" disabled={refreshing} style={styles.readMoreHit}
            onPress={reader.loadEarlierMemories}><Text style={styles.readMore}>Load earlier updates</Text></Pressable>)}
    </Animated.View>
  </Animated.ScrollView>;
}

const ignoreMarkers = () => {};

// Both views share the same items. The source viewer keeps its own scroll target.
function Evidence({ reader, assets, itemId, onClose }: Omit<EditionProps, 'active' | 'onEvidence'> & {
  itemId?: string; onClose: () => void;
}) {
  const scroll = useRef<ScrollView>(null);
  const insets = useSafeAreaInsets();
  return <Modal visible animationType="none" presentationStyle="fullScreen" onRequestClose={onClose}>
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.bar}>
        <Text style={styles.name}>Story reports</Text>
        <Pressable accessibilityRole="button" onPress={onClose} style={styles.iconButtonWide}>
          <Text style={styles.readMore}>Done</Text>
        </Pressable>
      </View>
      <ScrollView ref={scroll} contentContainerStyle={styles.content}>
        <StoryAssociation selection={assets} events={reader.detail?.events ?? []} />
        <StoryReports reader={reader} itemId={itemId}
          scrollTo={y => scroll.current?.scrollTo({ y: Math.max(0, y - 12), animated: false })} />
      </ScrollView>
    </View>
  </Modal>;
}

function OriginalUpdate({ id, storageKey, active, onClose, storySlug }: {
  id: string; storageKey: string; active: boolean; onClose: () => void; storySlug: string;
}) {
  const ids = useMemo(() => [id], [id]);
  const { posts, error, retry } = useSavedPosts(ids, true);
  const { reading, toggle } = useReading(storageKey, active);
  const reduced = useReducedMotion();
  const post = posts?.find(item => item.id === id);
  return <UpdateDetail post={post} returnStorySlug={storySlug} now={new Date()} active={active} reduced={reduced} onClose={onClose}
    onRetry={error || posts ? retry : undefined}
    saved={reading?.saved.includes(id)} toggle={reading ? () => toggle(id) : undefined} />;
}

function TimelineEntry({ item, last, selected, expanded, onToggle, onSelect, openPost, onPosition }: {
  item: StoryMarker; last: boolean; selected: boolean; expanded: boolean;
  onToggle: () => void; onSelect?: () => void; openPost: (id: string) => void; onPosition: (y: number) => void;
}) {
  const long = item.text.length > 320;
  const copy = <>
    <View style={styles.stamp}>
      <Text style={[styles.eventDate, selected && styles.highlight]}>
        {storyChartTime(Date.parse(item.occurredAt))}
      </Text>
      {onSelect ? <Text style={[styles.chartLink, selected && styles.highlight]}>Chart ↑</Text> : null}
    </View>
    <Text style={styles.eventText} numberOfLines={long && !expanded ? 5 : undefined}>{item.text}</Text>
  </>;
  return <View style={styles.event} onLayout={event => onPosition(event.nativeEvent.layout.y)}>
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
  edition: { flex: 1, backgroundColor: FEED_TOKENS.colors.ground },
  readerContent: { paddingHorizontal: 18, paddingBottom: 32 },
  entity: { paddingTop: 12, flexDirection: 'row', alignItems: 'center', gap: 9, paddingBottom: 17 },
  entityName: { flex: 1, gap: 4 },
  name: { color: FEED_TOKENS.colors.text, fontSize: 21, fontWeight: '800', letterSpacing: -.7 },
  date: { color: FEED_TOKENS.colors.textDim, fontSize: 13, fontWeight: '500' },
  quote: { width: '40%', minHeight: 60, justifyContent: 'center', alignItems: 'flex-end' },
  price: { color: FEED_TOKENS.colors.text, fontWeight: '800', letterSpacing: -.9, fontVariant: ['tabular-nums'] },
  headline: { color: FEED_TOKENS.colors.text, fontWeight: '800', letterSpacing: -1.5, marginBottom: 7 },
  lead: { color: FEED_TOKENS.colors.text, fontSize: 17, lineHeight: 23, letterSpacing: -.2, paddingBottom: 6 },
  pinned: { height: chartHeight, zIndex: 2, marginHorizontal: -12, backgroundColor: FEED_TOKENS.colors.ground,
    transformOrigin: 'top' },
  reports: { flex: 1, alignItems: 'center', minHeight: 44, justifyContent: 'center' },
  iconButtonWide: { minHeight: 44, marginLeft: 'auto', justifyContent: 'center' },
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
  stamp: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 8 },
  chartLink: { color: FEED_TOKENS.colors.textDim, fontSize: 12 },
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
});
