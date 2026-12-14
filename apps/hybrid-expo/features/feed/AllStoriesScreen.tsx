import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { TopicMosaic, TopicMosaicSkeleton } from './components/TopicMosaic';
import { FeedSectionState } from './components/feed-section-state';
import { mosaicPages } from './feed-mosaic';
import { dropStaleMarketPrices } from './feed-section-cache';
import { fetchStoriesPage } from './stories.api';
import { FEED_TOKENS } from './feed-design';
import type { StorySummary } from './feed.types';

export function StoryMosaicList({ active }: { active: boolean }) {
  const [rows, setRows] = useState<StorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<'head' | 'tail' | null>(null);
  const cursor = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const [now, tick] = useState(() => new Date());
  useFocusedAppStateInterval(() => tick(new Date()), 60_000, { enabled: active });
  const load = useCallback(async (more = false) => {
    if (request.current || !active || (more && !cursor.current)) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const page = await fetchStoriesPage({ signal: controller.signal, cursor: more ? cursor.current : null });
      if (controller.signal.aborted) return;
      cursor.current = page.nextCursor;
      setRows(previous => {
        const entities = new Map<string, StorySummary>();
        for (const row of [...(more ? previous : []), ...page.stories]) {
          const id = row.entityId ?? row.storySlug;
          if (!entities.has(id)) entities.set(id, row);
        }
        return [...entities.values()];
      });
      setFailed(null);
    } catch {
      if (!controller.signal.aborted) setFailed(more ? 'tail' : 'head');
    } finally {
      if (!controller.signal.aborted) { setLoading(false); request.current = null; }
    }
  }, [active]);
  useEffect(() => {
    if (active && !rows.length) void load();
    return () => { request.current?.abort(); request.current = null; setLoading(false); };
  }, [active, load]);
  return <FlatList data={mosaicPages(dropStaleMarketPrices(rows, now.getTime()), true)}
    contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 36 }}
    keyExtractor={item => item.items[0]!.entityId ?? item.items[0]!.storySlug}
    renderItem={({ item }) => <TopicMosaic active={active} stories={item.items} now={now} />}
    refreshing={loading && rows.length > 0} onRefresh={() => void load()}
    onEndReachedThreshold={0.7} onEndReached={() => { if (!failed) void load(true); }}
    ListHeaderComponent={loading || rows.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
      <Text accessibilityRole="header" style={{ color: FEED_TOKENS.colors.text, fontSize: FEED_TOKENS.type.section, fontWeight: '700' }}>Developing stories</Text>
      <Text style={{ color: FEED_TOKENS.colors.textDim, fontSize: FEED_TOKENS.type.caption }}>Related markets · 24h</Text>
    </View> : null}
    ListEmptyComponent={loading ? <TopicMosaicSkeleton />
      : !failed ? <FeedSectionState title="No developing stories" /> : null}
    ListFooterComponent={failed ? <FeedSectionState title={failed === 'tail' ? 'More stories unavailable' : 'Stories unavailable'}
      text={rows.length ? 'Showing the last loaded stories.' : undefined} onRetry={() => void load(failed === 'tail')} /> : null}
  />;
}

export default function AllStoriesScreen() {
  const focused = useIsFocused();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom, backgroundColor: FEED_TOKENS.colors.screen }}>
    <Pressable accessibilityLabel="Back to Feed" accessibilityRole="button" onPress={() => router.back()} style={{ padding: 16 }}>
      <Text style={{ fontSize: 20, color: FEED_TOKENS.colors.text }}>‹  Developing stories</Text>
    </Pressable>
    <StoryMosaicList active={focused} />
  </View>;
}
