import { MarketCreditScope, MarketCreditSummary } from '@/components/MarketCredit';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, useWindowDimensions, View, type ScrollViewProps, type ViewToken } from 'react-native';
import { FEED_TOKENS, monoFontFamily } from '../feed-design';
import { groupLatest, reportPair, windowMs, type LatestGroup } from '../latest-groups';
import { latestClock, latestDay, latestStamp } from '../latest-time';
import { sampleTimeline, timeline } from '../timeline';
import { useTimeline } from '../use-timeline';
import { FeedSectionState } from './feed-section-state';
import { Identity } from './update-header';
import { LatestMarket } from './LatestMarket';
import { LatestReader } from './LatestReader';
import { LatestTicks } from './LatestTicks';

const colors = FEED_TOKENS.colors;
const viewabilityConfig = { itemVisiblePercentThreshold: 1 };
const maintainPosition = { minIndexForVisible: 0 };

export function UpdatesListSkeleton() {
  return <View accessible accessibilityLabel="Loading updates" accessibilityState={{ busy: true }}>
    {[0, 1, 2].map(i => <View key={i} style={[styles.row, { gap: 12, paddingVertical: 16 }]}>
      {[90, 210, 180, 120].map(width => <View key={width} style={{ width, height: 14, borderRadius: 4, backgroundColor: colors.lift }} />)}
    </View>)}
  </View>;
}

type LatestListProps = {
  updateId?: string; storageKey: string; active: boolean; onScroll?: ScrollViewProps['onScroll']; bottomPadding: number;
};

export function LatestList(props: LatestListProps) {
  const feed = useTimeline(props.active);
  // Public pages survive wallet hydration. Selections and open readers don't.
  const { release } = feed;
  const key = JSON.stringify([props.storageKey, props.updateId]);
  useEffect(() => { release(); }, [key, release]);
  return <ReaderList key={key} {...props} feed={feed} />;
}

type Article = { items: TimelineUpdate[]; initialId: string; endMs: number };

function ReaderList({ updateId, active, onScroll, bottomPadding, feed }: LatestListProps & {
  feed: ReturnType<typeof useTimeline>;
}) {
  const { page, error, load, busy, hold, release } = feed;
  const groups = useMemo(() => groupLatest(page.updates, page.asOf), [page]);
  const endMs = Math.floor(page.asOf / 3_600_000) * 3_600_000;
  const [visible, setVisible] = useState<string[]>([]);
  const [tickHeld, setTickHeld] = useState(false);
  const [selections, setSelections] = useState(new Map<string, string>());
  const [article, setArticle] = useState<Article | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, retry] = useState(0);
  const handled = useRef(false);
  const opened = useRef(false);
  const scrolling = useRef(false);
  const inspecting = useRef(false);
  useEffect(() => {
    if (!active) {
      setTickHeld(false);
      scrolling.current = false;
      inspecting.current = false;
    } else if (opened.current) hold();
  }, [active, hold]);
  const viewChanged = useRef(({ viewableItems }: { viewableItems: ViewToken<LatestGroup>[] }) =>
    setVisible(viewableItems.map(token => token.item.key))).current;
  const { width, fontScale } = useWindowDimensions();
  const narrow = width < 355;
  const stacked = fontScale > 1.4;
  const height = Math.ceil((stacked ? 98 : 60) * Math.max(1, fontScale)) + 10;

  const open = useCallback((next: Article) => {
    if (opened.current) return;
    opened.current = true;
    handled.current = true;
    hold();
    setUnavailable(false);
    setArticle(next);
  }, [hold]);
  function close() {
    setArticle(null);
    opened.current = false;
    release();
  }
  useEffect(() => {
    if (!active || !updateId || handled.current) return;
    const controller = new AbortController();
    setUnavailable(false);
    void timeline(controller.signal, null, [updateId]).then(result => {
      if (controller.signal.aborted || handled.current) return;
      const post = result.updates.find(row => row.id === updateId);
      if (!post) { setUnavailable(true); return; }
      open({ initialId: post.id, items: [post], endMs: Math.floor(Date.now() / 3_600_000) * 3_600_000 });
    }, () => { if (!controller.signal.aborted && !handled.current) setUnavailable(true); });
    return () => controller.abort();
  }, [updateId, active, attempt, open]);

  function releaseTouch() {
    if (!scrolling.current && !opened.current && !inspecting.current) release();
  }
  function endScroll() {
    scrolling.current = false;
    releaseTouch();
  }
  function explain() {
    const range = page.asOf ? latestDay(page.asOf - windowMs) + ' – ' + latestStamp(page.asOf) + '\n\n' : '';
    Alert.alert('Latest · 48 hours', range +
      'Topics appear in order of their newest report. Tap a headline to read it. Tap or drag the ticks on the right to switch reports, newest at the top.\n\n' +
      'Slide along a chart to inspect hourly USD closes from CoinGecko. The percentage shows the change over 48 hours. Dots mark publications. Reported prices may differ from the nearest hourly close.');
  }
  const header = <>
    <View style={styles.edition}>
      <Pressable accessibilityRole="button" accessibilityHint="About this window and how to select reports"
        style={styles.about} onPress={explain}>
        <Text style={styles.window}>48h</Text>
        {page.asOf ? <Text style={styles.small}>{latestStamp(page.asOf)}</Text> : null}
        <MaterialIcons name="info-outline" size={17} color="#a4c4d1" />
      </Pressable>
      {sampleTimeline ? <Text style={styles.small}>Sample data</Text> : null}
      <MarketCreditSummary style={[styles.small, styles.credit, width / fontScale >= 345 && { maxWidth: 88 * fontScale }]} />
    </View>
    {error === 'head' ? <FeedSectionState title="Updates unavailable"
      text={groups.length ? 'Showing the last loaded updates.' : undefined} onRetry={() => void load()} /> : null}
  </>;

  return <>
    {updateId && !handled.current ? unavailable
      ? <FeedSectionState title="This update is unavailable" onRetry={() => retry(n => n + 1)} />
      : <FeedSectionState loading title="Loading update" /> : null}
    <MarketCreditScope><FlatList data={groups} keyExtractor={group => group.key}
      contentContainerStyle={{ paddingBottom: bottomPadding }}
      maintainVisibleContentPosition={maintainPosition}
      viewabilityConfig={viewabilityConfig} onViewableItemsChanged={viewChanged}
      onTouchStart={hold} onTouchCancel={releaseTouch} onTouchEnd={releaseTouch}
      onScroll={onScroll} scrollEventThrottle={16}
      onScrollBeginDrag={() => { scrolling.current = true; hold(); }}
      onScrollEndDrag={endScroll} onMomentumScrollBegin={() => { scrolling.current = true; hold(); }}
      onMomentumScrollEnd={endScroll}
      // Android's SwipeRefreshLayout intercepts vertical motion independently of the list.
      scrollEnabled={!tickHeld}
      refreshControl={<RefreshControl enabled={!tickHeld}
        refreshing={busy === 'head' && groups.length > 0} onRefresh={() => void load()} />}
      ListHeaderComponent={header}
      ListEmptyComponent={busy ? <UpdatesListSkeleton /> : !error ? <FeedSectionState title="No updates in the last 48 hours" /> : null}
      ListFooterComponent={error === 'tail' ? <FeedSectionState title="Older updates unavailable" onRetry={() => void load('tail')} />
        : busy === 'tail' && groups.length ? <FeedSectionState loading title="Earlier updates" /> : null}
      renderItem={({ item: { key, items } }) => {
        const selected = selections.get(key);
        const index = Math.max(0, items.findIndex(post => post.id === selected));
        const multi = items.length > 1;
        function select(i: number) {
          const post = items[i];
          if (post) setSelections(previous => new Map(previous).set(key, post.id));
        }
        return <View style={[styles.row, { paddingHorizontal: Math.min(22, Math.max(14, width * 0.045)) }]}>
          <LatestMarket items={items} index={index} endMs={endMs} onSelect={select}
            onInteraction={dragging => {
              inspecting.current = dragging;
              if (dragging) hold();
              else releaseTouch();
            }}
            active={active && !article && visible.includes(key)} header={<Identity post={items[0]!} />} />
          <View style={styles.reports}>
            <View style={{ flex: 1 }}>
              {reportPair(items, index).map((post, i) => {
                const ms = Date.parse(post.publishedAt);
                const focused = post.id === items[index]!.id;
                return <Pressable key={post.id} accessibilityRole="button"
                  accessibilityLabel={latestStamp(ms) + '. ' + post.headline}
                  accessibilityState={{ selected: focused }}
                  onPress={() => open({ items, initialId: post.id, endMs })}
                  style={({ pressed }) => [styles.story, multi && { height }, i > 0 && styles.rule,
                    stacked && styles.stacked, pressed && styles.pressed]}>
                  <View style={stacked ? styles.stampRow : { width: (narrow ? 43 : 48) * fontScale }}>
                    <Text style={[styles.clock, focused && styles.gold]}>{latestClock(ms)}</Text>
                    <Text style={styles.day}>{latestDay(ms)}</Text>
                  </View>
                  <Text numberOfLines={multi ? 3 : undefined} style={[styles.title, !focused && styles.near,
                    multi && { fontSize: narrow || !focused ? 14 : 15, lineHeight: 19 }, stacked && { flex: 0 }]}>
                    {post.headline}
                  </Text>
                  {!multi && !stacked ? <MaterialIcons name="chevron-right" size={16} color="#7da7b3" /> : null}
                </Pressable>;
              })}
            </View>
            {multi ? <LatestTicks items={items} index={index} onSelect={select} height={height * 2} onInteraction={held => {
              setTickHeld(held);
              if (held) hold();
              else releaseTouch();
            }} /> : null}
          </View>
        </View>;
      }}
    /></MarketCreditScope>
    {article ? <LatestReader key={article.initialId} {...article} active={active} onClose={close} /> : null}
  </>;
}

const styles = StyleSheet.create({
  about: { flexDirection: 'row', gap: 6, alignItems: 'center', minHeight: 40, flexWrap: 'wrap', flexShrink: 1 },
  edition: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', paddingHorizontal: 16, columnGap: 8 },
  credit: { marginLeft: 'auto', textAlign: 'right', fontSize: 11, lineHeight: 14, paddingVertical: 4 },
  window: { color: colors.text, fontSize: 12, fontWeight: '700', borderRightColor: '#185162', borderRightWidth: 1, paddingRight: 6 },
  small: { color: '#a4c4d1', fontSize: 12 },
  row: { paddingVertical: 6, paddingHorizontal: 16, backgroundColor: '#042735', borderBottomWidth: 1, borderBottomColor: '#185162' },
  reports: { flexDirection: 'row', alignItems: 'center' },
  story: { flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 44, paddingVertical: 4 },
  stacked: { flexDirection: 'column', alignItems: 'stretch', justifyContent: 'center', gap: 4 },
  stampRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  rule: { borderTopWidth: 1, borderTopColor: '#123c4a' },
  pressed: { backgroundColor: colors.lift },
  clock: { fontFamily: monoFontFamily(), color: '#a4c4d1', fontSize: 14, fontWeight: '600', letterSpacing: -0.3 },
  gold: { color: colors.accent },
  day: { color: '#a4c4d1', fontSize: 11 },
  title: { flex: 1, color: colors.text, fontSize: 16, lineHeight: 21, fontWeight: '600', letterSpacing: -0.19 },
  near: { color: '#b7d0da', fontWeight: '500' },
});
