import { useEffect, useState } from 'react';
import { AppState, StyleSheet, View, type ScrollViewProps } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWallet } from '@/hooks/useWallet';
import { usePrivyEvmWallet } from '@/features/chain/usePrivyEvmWallet';
import { FeedHeader } from './components/FeedHeader';
import { SegmentedTabs } from './components/ui/SegmentedTabs';
import { LatestList } from './components/latest-list';
import ActivityScreen from './ActivityScreen';
import { StoryMosaicList } from './AllStoriesScreen';
import CalendarScreen from './CalendarScreen';
import { FEED_COLORS as color } from './feed.constants';
import { widgetTarget } from './widget-state';
import { sampleTimeline } from './timeline';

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
  const raw = useLocalSearchParams<{ widget?: string; observed?: string; tab?: string; updateId?: string; eventId?: string; day?: string; mint?: string }>();
  const params: typeof raw = raw.widget === '1' ? widgetTarget(raw) : raw;
  const initial = tabs.find(value => value.key === params.tab)?.key ?? 'Latest';
  const [tab, setTab] = useState(initial);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const [visited, setVisited] = useState([initial]);
  const wallet = useWallet();
  const evm = usePrivyEvmWallet();
  const storageKey = ['feed.visit.v1', sampleTimeline ? 'sample' : 'live', wallet.connected ? wallet.address : '', evm.address].join(':');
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
        {name === 'Latest' ? <LatestList updateId={params.updateId} key={storageKey} storageKey={storageKey} active={visible} bottomPadding={bottomPadding} onScroll={onScroll} />
          : name === 'Stories' ? <StoryMosaicList active={visible} />
          : name === 'Calendar' ? <CalendarScreen active={visible} embedded day={params.day} eventId={params.eventId} />
          : <ActivityScreen active={visible} />}
      </View>;
    })}
  </View>;
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: color.screen } });
