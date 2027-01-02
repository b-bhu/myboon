import { requestCatalog } from '@/lib/token-catalog-schedule';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View, type ScrollViewProps } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReadingKey } from './use-timeline';
import { FeedHeader } from './components/FeedHeader';
import { SegmentedTabs } from './components/ui/SegmentedTabs';
import { LatestList } from './components/latest-list';
import { FeedSectionState } from './components/feed-section-state';
import ActivityScreen from './ActivityScreen';
import { StoryMosaicList } from './AllStoriesScreen';
import CalendarScreen from './CalendarScreen';
import { FEED_COLORS as color } from './feed.constants';
import { feedTabKey, isFeedHydration, isFeedV5Enabled, restoreFeedTab } from './feed-home';
import { feedEntry, resolveFeedTab, type FeedEntry, type FeedParams, type FeedTab } from './feed-state';
import {
  arriveLatest, cancelLatest, claimLatest, clearLatest, hydrateClaim, hydrateLatest, idleLatest,
  latestFailure, releaseLatest, resolveLatest, retryLatest, settleLatest, type PendingLatest,
} from './legacy-latest';
import { fetchLatestDestination } from './stories.api';
import { widgetTarget } from './widget-state';

export default function FeedScreen() {
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  return <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
    <FeedHeader />
    <FeedTabs active={focused} bottomPadding={24} />
  </View>;
}

const tabs = ['Latest', 'Stories', 'Calendar', 'Activity'].map(label => ({ key: label, label }));
const storyTabs = tabs.slice(1);
const storiesHome = { pathname: '/feed' as const, params: { tab: 'Stories' } };

type FeedTabsProps = {
  active: boolean; bottomPadding: number; onScroll?: ScrollViewProps['onScroll'];
};

function lookupStatus(error: unknown) {
  return error && typeof error === 'object' && 'status' in error && typeof error.status === 'number'
    ? error.status : undefined;
}

export function FeedTabs({ feedV5 = isFeedV5Enabled(), ...props }: FeedTabsProps & { feedV5?: boolean }) {
  const storageKey = useReadingKey();
  const router = useRouter();
  const { widget, tab, observed, expires, status, updateId, day, eventId, mint, activityEventId } =
    useLocalSearchParams<FeedParams>();
  const target = { tab, observed, expires, status, updateId, day, eventId, mint, activityEventId };
  const signature = JSON.stringify([widget, target]);
  // Resolve a widget only on arrival. Expiry while reading must not close
  // an open sheet. The Android route can also outlive the signed-in owner.
  const capture = () => ({ signature, params: widget === '1' ? widgetTarget(target) : target, owner: storageKey });
  const [intent, setIntent] = useState(capture);
  const [pending, setPending] = useState<PendingLatest>(idleLatest);
  const holder = useRef({}).current;
  const covered = useRef(false);
  const [duplicate, setDuplicate] = useState(false);
  if (intent.signature !== signature) setIntent(capture());
  else if (intent.owner && intent.owner !== storageKey) {
    setIntent({ ...intent, owner: isFeedHydration(intent.owner, storageKey) ? storageKey : '' });
  }
  const params = intent.owner === storageKey ? intent.params : undefined;
  const latestId = feedV5 && params ? feedEntry(feedV5, params)?.updateId : undefined;
  let nextPending = pending;
  let nextDuplicate = false;
  if (!feedV5) nextPending = idleLatest;
  else if (intent.owner && intent.owner !== storageKey) {
    nextPending = isFeedHydration(intent.owner, storageKey)
      ? hydrateLatest(pending, intent.owner, storageKey) : clearLatest();
  } else if (!latestId) nextPending = idleLatest;
  else if (pending.phase !== 'idle' && pending.phase !== 'held' && pending.phase !== 'resolving'
    && pending.latestId === latestId && pending.owner === storageKey) {
    nextPending = pending;
  } else if (claimLatest({ owner: storageKey, latestId, holder }) === 'duplicate') {
    nextDuplicate = true;
    nextPending = idleLatest;
  } else nextPending = arriveLatest(pending, { feedV5, owner: storageKey, latestId, session: intent.signature });
  if (nextPending !== pending) setPending(nextPending);
  if (nextDuplicate !== duplicate) setDuplicate(nextDuplicate);
  const hydrating = !!(feedV5 && intent.owner && intent.owner !== storageKey
    && isFeedHydration(intent.owner, storageKey));
  if (hydrating) hydrateClaim(holder, storageKey);
  else if (!feedV5 || !latestId || (intent.owner && intent.owner !== storageKey)) releaseLatest(holder);

  const pushed = useRef<string | null>(null);
  useEffect(() => () => releaseLatest(holder), [holder]);
  useEffect(() => {
    if (!duplicate) return;
    if (router.canGoBack?.()) router.back();
  }, [duplicate, router]);
  useEffect(() => {
    if (nextPending.phase !== 'opened') covered.current = false;
    else if (!props.active) covered.current = true;
    else if (covered.current) {
      releaseLatest(holder);
      covered.current = false;
    }
  }, [nextPending.phase, props.active, holder]);
  useEffect(() => {
    if (nextPending.phase !== 'held' || nextPending.owner !== storageKey) return;
    setPending(current => resolveLatest(current));
  }, [nextPending, storageKey]);
  useEffect(() => {
    if (pending.phase !== 'resolving' || pending.owner !== storageKey) return;
    const request = pending;
    const controller = new AbortController();
    void fetchLatestDestination(request.latestId, controller.signal).then(
      result => { if (!controller.signal.aborted) setPending(current => settleLatest(current, request, result)); },
      error => {
        if (controller.signal.aborted) return;
        const failure = latestFailure(lookupStatus(error));
        setPending(current => settleLatest(current, request, { status: failure }));
      },
    );
    return () => controller.abort();
  }, [pending, storageKey]);
  useEffect(() => {
    if (pending.phase !== 'opened') {
      pushed.current = null;
      return;
    }
    const key = pending.session + '\0' + pending.href;
    if (pushed.current === key) return;
    pushed.current = key;
    router.push(pending.href);
  }, [pending, router]);

  // Drop all mounted screens, pending reads and cursors on account or mode change.
  return <FeedSession key={JSON.stringify([storageKey, feedV5])} {...props}
    feedV5={feedV5} storageKey={storageKey} params={params} pending={nextPending}
    onRetryLatest={() => setPending(current => retryLatest(current))}
    onCancelLatest={() => {
      releaseLatest(holder);
      setPending(current => cancelLatest(current));
    }}
    onOpenStories={() => router.replace(storiesHome)} />;
}

type Navigation = { selected: FeedTab | null; visited: (FeedEntry & { key?: number })[] };
const hasDetail = (entry: FeedEntry) => entry.day || entry.eventId || entry.mint || entry.updateId;

function visit(previous: Navigation, entry: FeedEntry, fromLink = false): Navigation {
  const { tab } = entry;
  const known = previous.visited.find(item => item.tab === tab);
  // Preserve each native scroller and selection. Only an incoming detail
  // replaces the corresponding child, never an unrelated tab change.
  let visited = previous.visited;
  if (!known) visited = [...visited, entry];
  else if (fromLink && known !== entry && (hasDetail(known) || hasDetail(entry))) {
    // The same ID can be delivered again after the reader was dismissed.
    visited = visited.map(item => item === known ? { ...entry, key: (known.key ?? 0) + 1 } : item);
  }
  return { selected: tab, visited };
}

function FeedSession({ feedV5, storageKey, params, active, bottomPadding, onScroll, pending, onRetryLatest, onCancelLatest, onOpenStories }: FeedTabsProps & {
  feedV5: boolean; storageKey: string; params?: FeedParams; pending: PendingLatest;
  onRetryLatest: () => void; onCancelLatest: () => void; onOpenStories: () => void;
}) {
  const entry = useMemo(() => params ? feedEntry(feedV5, params) : null, [feedV5, params]);
  const preferenceKey = feedTabKey(storageKey, feedV5);
  const fallback = resolveFeedTab(feedV5);
  const [{ selected, visited }, navigate] = useState<Navigation>(() => {
    const initial = entry ?? (!preferenceKey ? { tab: fallback } : null);
    return { selected: initial?.tab ?? null, visited: initial ? [initial] : [] };
  });
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');

  // A warm intent beats a pending restore. Re-rendering the same route
  // after a manual tab change must not open it again.
  useLayoutEffect(() => {
    if (entry) navigate(previous => visit(previous, entry, true));
  }, [entry]);
  useEffect(() => {
    if (selected || entry) return;
    let current = true;
    void restoreFeedTab(storageKey, feedV5, key => AsyncStorage.getItem(key)).then(tab => {
      if (current) navigate(previous => previous.selected ? previous : visit(previous, { tab }));
    });
    return () => { current = false; };
  }, [selected, entry, storageKey, feedV5]);
  useEffect(() => {
    if (!active || !feedV5 || (selected && selected !== 'Stories')) requestCatalog();
  }, [active, feedV5, selected]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => listener.remove();
  }, []);

  return <View style={styles.screen}>
    <SegmentedTabs connected options={feedV5 ? storyTabs : tabs} value={selected ?? fallback} onChange={next => {
      const tab = resolveFeedTab(feedV5, next);
      const target = visited.find(item => item.updateId);
      if (feedV5 && target && tab !== target.tab) onCancelLatest();
      navigate(previous => visit(previous, { tab }));
      if (preferenceKey) void AsyncStorage.setItem(preferenceKey, tab).catch(() => {});
    }} />
    {visited.map(({ tab, key, updateId, day, eventId, mint }) => {
      const visible = active && foreground && tab === selected;
      const resolving = feedV5 && !!updateId && pending.phase !== 'cancelled';
      return <View key={tab} style={{ flex: 1, display: tab === selected ? 'flex' : 'none', paddingTop: feedV5 ? 12 : 0 }}>
        {resolving ? pending.phase === 'legacy' && pending.latestId === updateId
          ? <LatestList key={key} updateId={updateId} storageKey={storageKey} readerOnly
            active={visible} bottomPadding={bottomPadding} onScroll={onScroll} onOpenStories={onOpenStories} />
          : pending.phase === 'unavailable' && pending.latestId === updateId
            ? <View>
              <FeedSectionState title="This update is unavailable" />
              <Pressable accessibilityRole="button" accessibilityLabel="Open Stories" onPress={onOpenStories} style={styles.openStories}>
                <Text style={styles.openStoriesLabel}>Open Stories</Text>
              </Pressable>
            </View>
            : pending.phase === 'retry' && pending.latestId === updateId
              ? <FeedSectionState title="Could not open this update" onRetry={onRetryLatest} />
              : pending.phase === 'opened' && pending.latestId === updateId ? null
                : <FeedSectionState loading title="Loading update" />
          : pending.phase === 'cancelled' ? null
          : (tab === 'Latest' || updateId) && <LatestList key={key} updateId={updateId} storageKey={storageKey}
            readerOnly={feedV5} active={visible} bottomPadding={bottomPadding} onScroll={onScroll} />}
        {tab === 'Stories' && <StoryMosaicList active={visible} ranked={feedV5}
          traceSelected={active && tab === selected} traceForeground={foreground} />}
        {tab === 'Calendar' && <CalendarScreen key={key} active={visible} embedded feedV5={feedV5} day={day} eventId={eventId}
          traceSelected={active && tab === selected} traceForeground={foreground} />}
        {tab === 'Activity' && <ActivityScreen key={key} active={visible} mint={mint} eventId={eventId}
          traceSelected={active && tab === selected} traceForeground={foreground} />}
      </View>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.screen },
  openStories: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 },
  openStoriesLabel: { color: color.accent, fontSize: 13, fontWeight: '700' },
});
