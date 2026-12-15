import { MarketCreditScope, MarketCreditSummary } from '@/components/MarketCredit';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import { Bookmark, Identity } from './update-header';
import { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View, type ScrollViewProps, type ViewToken } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { FEED_TOKENS } from '../feed-design';
import { latestPreview } from '../latest-preview';
import { sampleTimeline, timeline } from '../timeline';
import { useReducedMotion } from '../use-reduced-motion';
import { useAnchorIndex, useReading, useSavedPosts, useTimeline } from '../use-timeline';
import { FeedSectionState } from './feed-section-state';
import { FeedSheet } from './ui/FeedSheet';
import { PricePreview, UpdateDetail } from './update-detail';

const colors = FEED_TOKENS.colors;
const empty: string[] = [];
const viewabilityConfig = { itemVisiblePercentThreshold: 1, minimumViewTime: 60 };
// FlatList already skips its header. Keep the top visible if the toolbar wraps,
// but hold the current post when live updates are prepended.
const maintainPosition = { minIndexForVisible: 0 };
const maintainTop = { ...maintainPosition, autoscrollToTopThreshold: 0 };

function LatestPreview({ item }: { item: TimelineUpdate }) {
  const preview = latestPreview(item.headline, item.body);
  return preview ? <Text style={styles.body} numberOfLines={2}>{preview}</Text> : null;
}

export function UpdatesListSkeleton() {
  return <View accessibilityLabel="Loading updates" style={{ gap: 12 }}>
    {[0, 1, 2].map(i => <View key={i} style={styles.post}>
      {[90, 210, 180, 120].map(width => <View key={width} style={{ width, height: 14, borderRadius: 4, backgroundColor: colors.lift }} />)}
    </View>)}
  </View>;
}

type LatestListProps = {
  updateId?: string; storageKey: string; active: boolean; onScroll?: ScrollViewProps['onScroll']; bottomPadding: number;
};

export function LatestList(props: LatestListProps) {
  const feed = useTimeline(props.active);
  // A replaced list may never receive the touch end for its pending update.
  useEffect(() => { feed.release(); }, [props.storageKey, feed.release]);
  return <ReaderList key={props.storageKey} {...props} feed={feed} />;
}

function ReaderList({ updateId, storageKey, active, onScroll, bottomPadding, feed }: LatestListProps & {
  feed: ReturnType<typeof useTimeline>;
}) {
  const { reading, toggle, remember, persist, failed } = useReading(storageKey, active);
  const reduced = useReducedMotion();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const anchor = reading?.anchor ?? null;
  const { page, error, newest, clearNew, load, busy, hold, release } = feed;
  const index = useAnchorIndex(active, anchor, feed);
  const [visible, setVisible] = useState<string[]>([]);
  const [menu, setMenu] = useState<'saved' | 'missed' | null>(null);
  const [post, open] = useState<TimelineUpdate | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, retry] = useState(0);
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!active || !updateId || handled.current === updateId) return;
    const controller = new AbortController();
    setUnavailable(false);
    void timeline(controller.signal, null, [updateId]).then(result => {
      if (controller.signal.aborted) return;
      const item = result.updates.find(row => row.id === updateId);
      if (item) { handled.current = updateId; open(item); }
      else setUnavailable(true);
    }, () => { if (!controller.signal.aborted) setUnavailable(true); });
    return () => controller.abort();
  }, [updateId, active, attempt]);
  const saved = reading?.saved ?? empty;
  const showSaved = menu === 'saved';
  const savedList = useSavedPosts(saved, active && showSaved && saved.length > 0);
  const ref = useRef<FlatList<TimelineUpdate>>(null);
  const heights = useRef(new Map<string, number>());
  const headerHeight = useRef(0);
  const offset = useRef(0);
  const resume = useRef(0);
  const [now, setNow] = useState(() => new Date());
  useFocusedAppStateInterval(() => setNow(new Date()), 60_000, { enabled: active, runImmediately: true });
  const viewChanged = useRef(({ viewableItems }: { viewableItems: ViewToken<TimelineUpdate>[] }) =>
    setVisible(viewableItems.map(token => token.item.id))).current;
  const rows = page.updates;
  const first = visible[0];
  function capture() {
    if (!active || !first || !reading || !rows.some(item => item.id === first)) return;
    let y = offset.current - headerHeight.current;
    for (const item of rows) {
      if (item.id === first) break;
      const height = heights.current.get(item.id);
      if (!height) { y = 0; break; }
      y -= height;
    }
    remember({ id: first, offset: Math.max(0, Math.round(y)) });
  }
  useEffect(capture, [first, reading, rows]);
  function savePosition() { capture(); persist(); }
  useEffect(() => () => { resume.current = 0; }, [active]);
  function jump() {
    if (index < 0 || !anchor) return;
    if (!resume.current) resume.current = 6;
    // Measured row positions already include the list header.
    ref.current?.scrollToIndex({ index, animated: false, viewOffset: -anchor.offset });
  }
  function jumpToLatest() {
    // Android can cancel an animated scroll when it reanchors variable-height rows.
    resume.current = 0;
    ref.current?.scrollToOffset({ offset: 0, animated: false });
    clearNew();
  }
  const missed = rows.slice(0, Math.max(0, index));
  const closeMenu = () => setMenu(null);
  function savedContent() {
    if (!reading || (saved.length && !savedList.posts && !savedList.error)) {
      return <View accessible accessibilityLabel="Loading saved updates" accessibilityState={{ busy: true }} style={{ gap: 24, paddingVertical: 16 }}>
        {(['82%', '64%'] as const).map(width => <View key={width} style={{ width, height: 14, borderRadius: 4, backgroundColor: colors.lift }} />)}
      </View>;
    }
    if (!saved.length) {
      if (failed) return <FeedSectionState title="Device reading history unavailable" />;
      return <View style={styles.empty}>
        <MaterialIcons name="bookmark-border" size={24} color={colors.textDim} />
        <Text style={[styles.body, { flex: 1 }]}>Tap the bookmark on an update to save it here.</Text>
      </View>;
    }
    if (savedList.error) return <FeedSectionState title="Saved updates unavailable" onRetry={savedList.retry} />;
    return saved.map(id => {
      const item = savedList.posts?.find(row => row.id === id);
      return <View key={id} style={{ paddingVertical: 8 }}>
        <Pressable accessibilityRole="button" disabled={!item} style={{ paddingRight: 52, minHeight: 44 }}
          onPress={() => item && open(item)}><Text style={styles.body}>{item?.headline ?? 'Update unavailable'}</Text></Pressable>
        <Bookmark saved toggle={() => toggle(id)} />
      </View>;
    });
  }
  const menuToolbar = <View style={[styles.menuHeading, { paddingLeft: 16 + insets.left, paddingRight: 8 + insets.right }]}>
    <Text accessibilityRole="header" style={[styles.title, { flex: 1 }]}>{showSaved ? 'Saved updates' : 'Since your last visit'}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={showSaved ? 'Close saved updates' : 'Close missed updates'} onPress={closeMenu} style={styles.close}>
      <MaterialIcons name="close" size={22} color={colors.text} />
    </Pressable>
  </View>;
  const newIndex = newest ? rows.findIndex(row => row.id === newest) : -1;
  const header = <View onLayout={event => { headerHeight.current = event.nativeEvent.layout.height; }}>
    <View style={styles.toolbar}>
      {index > 0 ? <>
        <Pressable accessibilityRole="button" accessibilityLabel={`${index} new since your visit`} onPress={() => setMenu('missed')} style={styles.action}>
          <Text style={styles.small}>{index} new</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={jump} style={styles.action}><Text style={styles.link}>Resume →</Text></Pressable>
      </> : null}
      {sampleTimeline ? <Text style={styles.small}>Sample data</Text> : null}
      <Pressable accessibilityRole="button" accessibilityLabel="Saved updates" onPress={() => setMenu('saved')}
        style={({ pressed }) => [styles.action, styles.savedAction, pressed && styles.pressed]}>
        <MaterialIcons name="bookmark" size={17} color={colors.accent} />
        <Text style={styles.link}>Saved updates</Text>
      </Pressable>
    </View>
    <MarketCreditSummary style={styles.small} />
    {error === 'head' ? <FeedSectionState title="Updates unavailable"
      text={rows.length ? 'Showing the last loaded updates.' : undefined} onRetry={() => void load()} /> : null}
  </View>;
  return <>
    {unavailable ? <FeedSectionState title="This update is unavailable" onRetry={() => retry(n => n + 1)} /> : null}
    {failed ? <Text style={styles.notice}>Device reading history unavailable</Text> : null}
    {newest ? <Pressable accessibilityRole="button" style={styles.action}
      onPress={jumpToLatest}>
      <Text style={styles.link}>↑ {newIndex > 0 ? newIndex + ' new updates' : 'New updates'}</Text>
    </Pressable> : null}
    <MarketCreditScope><FlatList ref={ref} data={rows} extraData={now} keyExtractor={item => item.id}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: bottomPadding }}
      maintainVisibleContentPosition={newest ? maintainPosition : maintainTop}
      viewabilityConfig={viewabilityConfig} onViewableItemsChanged={viewChanged}
      onTouchStart={hold} onTouchCancel={release} onTouchEnd={release}
      onScroll={event => { offset.current = event.nativeEvent.contentOffset.y; onScroll?.(event); }}
      onScrollEndDrag={savePosition} onMomentumScrollEnd={savePosition} scrollEventThrottle={16}
      onScrollToIndexFailed={({ index: target, averageItemLength }) => {
        ref.current?.scrollToOffset({ offset: headerHeight.current + target * averageItemLength, animated: false });
        if (--resume.current > 0) setTimeout(() => { if (resume.current > 0 && ref.current) jump(); }, 100);
      }}
      onScrollBeginDrag={() => { resume.current = 0; }}
      refreshing={busy === 'head' && rows.length > 0} onRefresh={() => void load()}
      onEndReachedThreshold={0.7} onEndReached={() => { if (!busy && !error) void load('tail'); }}
      ListHeaderComponent={header}
      ListEmptyComponent={busy ? <UpdatesListSkeleton /> : !error ? <FeedSectionState title="No published updates yet" /> : null}
      ListFooterComponent={error === 'tail' ? <FeedSectionState title="Older updates unavailable" onRetry={() => void load('tail')} />
        : busy === 'tail' ? <FeedSectionState loading title="Earlier updates" /> : null}
      renderItem={({ item, index: i }) => <View onLayout={event => heights.current.set(item.id, event.nativeEvent.layout.height)} style={{ paddingBottom: 12 }}>
        {i === index && index > 0 ? <Text style={styles.notice}>Your last visit</Text> : null}
        <View>
          <Pressable accessible={false} accessibilityRole="button" onPress={() => open(item)}
            style={({ pressed }) => [styles.post, pressed && styles.pressed]}>
            <View style={{ gap: 6 }} accessible accessibilityRole="button" onAccessibilityTap={() => open(item)}>
              <Identity post={item} now={now} />
              <Text style={styles.title}>{item.headline}</Text>
              <LatestPreview item={item} />
            </View>
            <PricePreview post={item} active={active && visible.includes(item.id)} />
          </Pressable>
          <Bookmark saved={saved.includes(item.id)} toggle={() => toggle(item.id)} />
        </View>
      </View>}
    /></MarketCreditScope>
    <FeedSheet visible={active && !!menu && !post} onClose={closeMenu}
      detail={{ toolbar: menuToolbar, maxHeight: Math.min(height * 0.94, height - insets.top) }}>
      <View style={{ paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right, paddingBottom: 28 + insets.bottom }}>
        {showSaved ? savedContent() : missed.map(item => <Pressable key={item.id} accessibilityRole="button" style={{ paddingVertical: 8, minHeight: 44 }}
          onPress={() => open(item)}><Text style={styles.body}>{item.headline}</Text></Pressable>)}
      </View>
    </FeedSheet>
    {post ? <UpdateDetail key={post.id} post={post} now={now} active={active} reduced={reduced} onClose={() => open(null)}
      saved={saved.includes(post.id)} toggle={() => toggle(post.id)} /> : null}
  </>;
}

const styles = StyleSheet.create({
  toolbar: { flexDirection: 'row', alignItems: 'center', columnGap: 12, flexWrap: 'wrap' },
  savedAction: { flexDirection: 'row', gap: 4, marginLeft: 'auto', paddingHorizontal: 4, borderRadius: 8 },
  menuHeading: { flexDirection: 'row', alignItems: 'center' },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  empty: { flexDirection: 'row', gap: 12, paddingVertical: 12, alignItems: 'center' },
  small: { color: colors.textDim, fontSize: 12 },
  action: { minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  link: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  notice: { color: colors.textDim, textAlign: 'center', paddingVertical: 12 },
  post: { padding: 12, paddingBottom: 14, gap: 6, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  pressed: { backgroundColor: colors.lift },
  title: { color: colors.text, fontSize: 18, lineHeight: 23, fontWeight: '700', letterSpacing: -0.28 },
  body: { color: colors.text, fontSize: 15, lineHeight: 22 },
});
