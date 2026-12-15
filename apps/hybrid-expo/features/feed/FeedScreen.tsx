import { useEffect, useMemo, useState } from 'react';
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
export function FeedTabs({ active, bottomPadding, onScroll }: {
  active: boolean; bottomPadding: number; onScroll?: ScrollViewProps['onScroll'];
}) {
  const raw = useLocalSearchParams<{ widget?: string; observed?: string; expires?: string; status?: string; tab?: string; updateId?: string; eventId?: string; day?: string; mint?: string; activityEventId?: string }>();
  // Resolve a widget at entry. Expiry during reading must not close an open sheet.
  const { widget, tab: targetTab, observed, expires, status, updateId, day, eventId, mint } = raw;
  const params: typeof raw = useMemo(() => {
    const target = { tab: targetTab, observed, expires, status, updateId, day, eventId, mint };
    return widget === '1' ? widgetTarget(target) : target;
  }, [widget, targetTab, observed, expires, status, updateId, day, eventId, mint]);
  const calendarEntry = targetTab === 'Calendar' ? JSON.stringify([day, eventId, observed, expires]) : undefined;
  const activityId = widget !== '1' && targetTab === 'Activity' && typeof mint === 'string'
    && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint) && typeof raw.activityEventId === 'string'
    && /^[a-zA-Z0-9_-]{1,180}$/.test(raw.activityEventId) ? raw.activityEventId : undefined;
  const activityEntry = targetTab === 'Activity' ? JSON.stringify([params.mint, activityId, observed]) : undefined;
  const initial = tabs.find(value => value.key === params.tab)?.key ?? 'Latest';
  const [tab, setTab] = useState(initial);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const [visited, setVisited] = useState([initial]);
  const storageKey = useReadingKey();
  // A warm Android intent can update the params of an existing Feed route.
  const latestEntry = targetTab === 'Latest' ? params.updateId : undefined;
  useEffect(() => {
    const target = calendarEntry ? 'Calendar' : activityEntry ? 'Activity' : latestEntry ? 'Latest' : null;
    if (!target) return;
    setVisited(names => names.includes(target) ? names : [...names, target]);
    setTab(target);
  }, [calendarEntry, activityEntry, latestEntry]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => listener.remove();
  }, []);
  return <View style={styles.screen}>
    <View style={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 12 }}>
      <SegmentedTabs options={tabs} value={tab} onChange={next => {
        if (!visited.includes(next)) setVisited([...visited, next]);
        setTab(next);
      }} />
    </View>
    {visited.map(name => {
      const visible = active && foreground && tab === name;
      return <View key={name} style={{ flex: 1, display: tab === name ? 'flex' : 'none' }}>
        {name === 'Latest' ? <LatestList updateId={params.updateId} storageKey={storageKey} active={visible} bottomPadding={bottomPadding} onScroll={onScroll} />
          : name === 'Stories' ? <StoryMosaicList active={visible} />
          : name === 'Calendar' ? <CalendarScreen key={calendarEntry} active={visible} embedded day={params.day} eventId={params.eventId} />
          : <ActivityScreen key={activityEntry} active={visible} mint={params.mint} eventId={activityId} />}
      </View>;
    })}
  </View>;
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: color.screen } });
