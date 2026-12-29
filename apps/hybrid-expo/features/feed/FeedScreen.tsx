import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { AppState, StyleSheet, View, type ScrollViewProps } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReadingKey } from './use-timeline';
import { FeedHeader } from './components/FeedHeader';
import { SegmentedTabs } from './components/ui/SegmentedTabs';
import { LatestList } from './components/latest-list';
import ActivityScreen from './ActivityScreen';
import { StoryMosaicList } from './AllStoriesScreen';
import CalendarScreen from './CalendarScreen';
import { FEED_COLORS as color } from './feed.constants';
import { feedTabKey, isFeedHydration, isFeedV5Enabled, restoreFeedTab } from './feed-home';
import { feedEntry, resolveFeedTab, type FeedEntry, type FeedParams, type FeedTab } from './feed-state';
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

type FeedTabsProps = {
  active: boolean; bottomPadding: number; onScroll?: ScrollViewProps['onScroll'];
};

export function FeedTabs({ feedV5 = isFeedV5Enabled(), ...props }: FeedTabsProps & { feedV5?: boolean }) {
  const storageKey = useReadingKey();
  const { widget, tab, observed, expires, status, updateId, day, eventId, mint, activityEventId } =
    useLocalSearchParams<FeedParams>();
  const target = { tab, observed, expires, status, updateId, day, eventId, mint, activityEventId };
  const signature = JSON.stringify([widget, target]);
  // Resolve a widget only on arrival. Expiry while reading must not close
  // an open sheet. The Android route can also outlive the signed-in owner.
  const capture = () => ({ signature, params: widget === '1' ? widgetTarget(target) : target, owner: storageKey });
  const [intent, setIntent] = useState(capture);
  if (intent.signature !== signature) setIntent(capture());
  else if (intent.owner && intent.owner !== storageKey) {
    setIntent({ ...intent, owner: isFeedHydration(intent.owner, storageKey) ? storageKey : '' });
  }
  // Drop all mounted screens, pending reads and cursors on account or mode change.
  return <FeedSession key={JSON.stringify([storageKey, feedV5])} {...props}
    feedV5={feedV5} storageKey={storageKey} params={intent.owner === storageKey ? intent.params : undefined} />;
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

function FeedSession({ feedV5, storageKey, params, active, bottomPadding, onScroll }: FeedTabsProps & {
  feedV5: boolean; storageKey: string; params?: FeedParams;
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
    const listener = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => listener.remove();
  }, []);

  return <View style={styles.screen}>
    <SegmentedTabs connected options={feedV5 ? storyTabs : tabs} value={selected ?? fallback} onChange={next => {
      const tab = resolveFeedTab(feedV5, next);
      navigate(previous => visit(previous, { tab }));
      if (preferenceKey) void AsyncStorage.setItem(preferenceKey, tab).catch(() => {});
    }} />
    {visited.map(({ tab, key, updateId, day, eventId, mint }) => {
      const visible = active && foreground && tab === selected;
      return <View key={tab} style={{ flex: 1, display: tab === selected ? 'flex' : 'none', paddingTop: feedV5 ? 12 : 0 }}>
        {/* #1704 owns mapping old IDs. Until resolved, open only the exact
            historical item above Stories without adding a fourth tab. */}
        {(tab === 'Latest' || updateId) && <LatestList key={key} updateId={updateId} storageKey={storageKey}
          readerOnly={feedV5} active={visible} bottomPadding={bottomPadding} onScroll={onScroll} />}
        {tab === 'Stories' && <StoryMosaicList active={visible} ranked={feedV5} />}
        {tab === 'Calendar' && <CalendarScreen key={key} active={visible} embedded day={day} eventId={eventId} />}
        {tab === 'Activity' && <ActivityScreen key={key} active={visible} mint={mint} eventId={eventId} />}
      </View>;
    })}
  </View>;
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: color.screen } });
