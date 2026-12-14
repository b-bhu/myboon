import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { TimelineAsset, TimelineUpdate } from '@myboon/shared/latest-updates';
import type { MarketAction } from '@myboon/shared/market-data';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FEED_TOKENS } from '../feed-design';
import { storyHref } from '../feed-stories';
import { comparable, playback, type Playback, type Window } from '../inline-replay';
import { resolveActions } from '../takeAction.routes';
import { readFeed, useReplay } from '../use-replay';
import { useReducedMotion } from '../use-reduced-motion';
import { sampleTimeline } from '../timeline';
import { FeedSectionState } from './feed-section-state';
import { FeedSheet } from './ui/FeedSheet';
import { SegmentedTabs } from './ui/SegmentedTabs';
import { InlineChart } from './inline-chart';
import { Bookmark, Identity } from './update-header';

const c = FEED_TOKENS.colors;
const windows = [{ key: 'at', label: 'At the time' }, { key: 'since', label: 'Since update' }];

export function PricePreview({ post, active }: { post: TimelineUpdate; active: boolean }) {
  const { lines } = useReplay(post, active, 'at', true);
  const line = lines[0];
  return line ? <View pointerEvents="none"><InlineChart lines={[line]} index={line.history.points.length - 1} /></View> : null;
}

type Destinations = { actions: MarketAction[]; entitySlug: string | null; related?: { kind: string; id: string; date?: string }[]; partial?: boolean };

export function DestinationRows({ subjectType = 'update', post, asset, active, pause, compare, expanded, expand, related }: {
  subjectType?: 'story' | 'update'; post: Pick<TimelineUpdate, 'id' | 'entityName' | 'entitySlug'>; asset?: TimelineAsset; active: boolean; pause: () => void;
  compare: boolean; expanded: boolean; expand: () => void; related: boolean;
}) {
  const router = useRouter();
  const [data, setData] = useState<Destinations | null>(null);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  async function load() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const path = '/feed/destinations?subjectType=' + subjectType + '&subjectId=' + encodeURIComponent(post.id)
      + (asset ? '&assetId=' + encodeURIComponent(asset.assetKey) : '');
    try {
      const result = await readFeed<Destinations>(path, controller.signal);
      if (controller.signal.aborted) return;
      setData(result);
      setError(!!result?.partial);
      return result;
    } catch {
      if (!controller.signal.aborted) { setData(null); setError(true); }
    }
  }
  useEffect(() => {
    if (active && !sampleTimeline) void load();
    return () => { request.current?.abort(); setData(null); };
  }, [active, post.id, asset?.assetKey]);
  const choices = resolveActions(asset, data?.actions ?? [])
    .filter(entry => related || entry.route.pathname !== '/markets/polymarket/market/[slug]');
  const links = Array.isArray(data?.related) ? data.related : [];
  const slug = subjectType === 'update' && related && (data?.entitySlug === post.entitySlug || links.some(link => link.kind === 'story' && link.id === post.entitySlug)) ? post.entitySlug : null;
  const activity = (!compare || expanded) && asset?.mint && links.some(link => link.kind === 'activity' && link.id === asset.mint) ? asset.mint : null;
  const calendar = related && links.find(link => link.kind === 'calendar' && link.date && link.id);
  if (!error && !choices.length && !slug && !activity && !calendar) return null;
  return <View style={{ gap: 6 }}>
    {choices.length ? <>
      {compare ? <Pressable style={styles.row} onPress={expand} accessibilityRole="button" accessibilityState={{ expanded }}>
        <Text style={styles.link}>Act · {asset?.name} {expanded ? '−' : '+'}</Text>
      </Pressable> : <Text style={styles.section}>Take action</Text>}
      {!compare || expanded ? choices.map(({ label, route }) => <Pressable key={JSON.stringify(route)}
        accessibilityRole="button" style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        onPress={async () => {
          pause();
          const refreshed = await load();
          const exact = resolveActions(asset, refreshed?.actions ?? []).find(row => JSON.stringify(row.route) === JSON.stringify(route));
          if (exact?.label === label) router.push(exact.route);
        }}><Text style={styles.link}>{label}  ›</Text></Pressable>) : null}
    </> : null}
    {slug || activity || calendar ? <>
      <Text style={styles.section}>Continue exploring</Text>
      {activity ? <Pressable style={styles.row} accessibilityRole="link" onPress={() => {
        pause(); router.push({ pathname: '/feed', params: { tab: 'Activity', mint: activity } });
      }}><Text style={styles.link}>{asset?.name} · Activity  ›</Text></Pressable> : null}
      {calendar ? <Pressable style={styles.row} accessibilityRole="link" onPress={() => {
        pause(); router.push({ pathname: '/feed', params: { tab: 'Calendar', eventId: calendar.id, day: calendar.date } });
      }}><Text style={styles.link}>Calendar · {calendar.date}  ›</Text></Pressable> : null}
      {slug ? <Pressable accessibilityRole="link" style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        onPress={() => { pause(); router.push(storyHref(slug)); }}>
        <Text style={styles.link}>{post.entityName} · Developing story  ›</Text>
      </Pressable> : null}
    </> : null}
    {error ? <FeedSectionState title="Some destinations unavailable" onRetry={() => void load()} /> : null}
  </View>;
}

export function UpdateDetail({ post, active, onClose, saved, toggle }: {
  post: TimelineUpdate; active: boolean; onClose: () => void; saved?: boolean; toggle?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [view, setView] = useState<Window>('at');
  const [choice, setChoice] = useState<string | null>(null);
  const [expanded, expand] = useState<string | null>(null);
  const [state, setState] = useState<Playback | null>(null);
  const reduced = useReducedMotion();
  const { assets, lines, error, loading, retry } = useReplay(post, active, view);
  const compare = comparable(lines);
  const comparing = choice === 'compare' && compare.length > 1;
  const selected = assets.find(asset => asset.assetKey === choice) ?? assets[0];
  const shown = comparing ? compare : lines.filter(line => line.asset.assetKey === selected?.assetKey);
  const last = (shown[0]?.history.points.length ?? 1) - 1;
  const current = state ?? { index: last, playing: false };
  const pause = () => setState(value => value && { ...value, playing: false });
  useEffect(() => {
    if (!active || reduced || !last) { pause(); return; }
    if (!state?.playing) return;
    const timer = setInterval(() => setState(value => value && playback(value, 'tick', last)), 300);
    return () => clearInterval(timer);
  }, [active, reduced, last, state?.playing]);
  const options = assets.map(asset => ({ key: asset.assetKey, label: asset.symbol }));
  if (compare.length) options.push({ key: 'compare', label: 'Compare' });
  const destinations = comparing ? shown.map(line => line.asset) : [selected];
  return <FeedSheet visible={active} onClose={onClose}>
    <View style={{ gap: 12, paddingBottom: insets.bottom }}>
      <View style={styles.heading}>
        <Text style={styles.section}>Latest update</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close update" hitSlop={10} onPress={onClose}>
          <Text style={styles.title}>×</Text>
        </Pressable>
      </View>
      <View style={{ paddingVertical: 10 }}>
        <Identity post={post} />
        {toggle ? <Bookmark toggle={toggle} saved={!!saved} /> : null}
      </View>
      <Text selectable accessibilityRole="header" style={styles.title}>{post.headline}</Text>
      <Text selectable style={styles.body}>{post.body}</Text>
      {options.length > 1 ? <SegmentedTabs value={comparing ? 'compare' : selected!.assetKey} options={options}
        onChange={key => { setChoice(key); setState(null); expand(null); }} /> : null}
      {assets.some(item => item.chart) && (shown.length || error || loading || options.length > 1 || view === 'since') ? <>
        <SegmentedTabs value={view} options={windows} onChange={key => { setView(key as Window); setState(null); }} />
        {shown.length ? <InlineChart lines={shown} index={current.index} playing={current.playing} reduced={reduced}
          play={() => setState(playback(current, 'toggle', last, reduced))}
          inspect={index => setState(playback(current, index, last))} />
          : !error ? <FeedSectionState title={loading ? 'Price history' : 'No complete history for this window'} loading={loading} /> : null}
        {error ? <FeedSectionState title="Some market data unavailable" onRetry={retry} /> : null}
      </> : null}
      {destinations.map((asset, i) => <DestinationRows key={asset?.assetKey ?? post.id} post={post} active={active}
        related={i === destinations.length - 1} asset={asset} compare={comparing} pause={pause}
        expanded={expanded === asset?.assetKey} expand={() => expand(expanded === asset?.assetKey ? null : asset!.assetKey)} />)}
    </View>
  </FeedSheet>;
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontWeight: '700', color: c.text, fontSize: 24, lineHeight: 30 },
  section: { fontWeight: '700', fontSize: 17, color: c.text, marginTop: 8 },
  body: { color: c.text, lineHeight: 23, fontSize: 15 },
  link: { color: c.accent, fontSize: 15, fontWeight: '600' },
  row: { padding: 14, backgroundColor: c.card, borderRadius: 8 },
  pressed: { backgroundColor: c.lift },
});
