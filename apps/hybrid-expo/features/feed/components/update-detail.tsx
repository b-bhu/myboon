import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { TimelineAsset, TimelineUpdate } from '@myboon/shared/latest-updates';
import type { MarketAction } from '@myboon/shared/market-data';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FEED_TOKENS } from '../feed-design';
import { storyHref } from '../feed-stories';
import { comparable, playback, type Playback, type Window } from '../inline-replay';
import { resolveActions } from '../takeAction.routes';
import { readFeed, useReplay } from '../use-replay';
import { sampleTimeline } from '../timeline';
import { FeedSectionState } from './feed-section-state';
import { FeedSheet } from './ui/FeedSheet';
import { SegmentedTabs } from './ui/SegmentedTabs';
import { InlineChart } from './inline-chart';
import { LatestDestinations } from './latest-destinations';
import { Bookmark, Identity } from './update-header';

const c = FEED_TOKENS.colors;
const COMPARE = ':compare';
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

type UpdateProps = {
  post: TimelineUpdate; now: Date; active: boolean; reduced: boolean; saved?: boolean; toggle?: () => void;
};

type DetailProps = Omit<UpdateProps, 'post'> & {
  post?: TimelineUpdate; onClose: () => void; onRetry?: () => void;
};

function UpdateFrame({ onClose, onRetry, children, ...props }: DetailProps & { children?: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const toolbar = <View style={[styles.heading, { paddingLeft: 16 + insets.left, paddingRight: 8 + insets.right }]}>
    <Text accessibilityRole="header" style={styles.headingText}>Latest update</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="Close update" style={styles.close} onPress={onClose}>
      <Text style={styles.closeText}>×</Text>
    </Pressable>
  </View>;
  return <FeedSheet visible={props.active} reducedMotion={props.reduced} onClose={onClose}
    detail={{ toolbar, maxHeight: Math.min(height * 0.94, height - insets.top) }}>
    <View style={{ gap: 12, paddingTop: 16, paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right, paddingBottom: 28 + insets.bottom }}>
      {children ? children
        : onRetry ? <FeedSectionState title="This update is unavailable" onRetry={onRetry} />
        : <View accessible accessibilityLabel="Loading update" accessibilityState={{ busy: true }} style={{ gap: 12 }}>
            <View style={{ width: '34%', height: 28, borderRadius: 6, backgroundColor: c.lift }} />
            <View style={{ height: 48, borderRadius: 6, backgroundColor: c.lift }} />
            {[0, 1, 2].map(i => <View key={i} style={{ gap: 9, marginVertical: 8 }}>
              {(['100%', '93%', '98%', '65%'] as const).map(width =>
                <View key={width} style={{ width, height: 13, borderRadius: 4, backgroundColor: c.lift }} />)}
            </View>)}
          </View>}
    </View>
  </FeedSheet>;
}

// Android unmounts the modal body on blur. Keep the reading session above it.
export function UpdateDetail(props: DetailProps) {
  const { post, now, active, reduced, saved, toggle } = props;
  const [view, setView] = useState<Window>('at');
  const [choice, setChoice] = useState<string | null>(null);
  const [expanded, expand] = useState<string | null>(null);
  const [state, setState] = useState<Playback | null>(null);
  const { assets, lines, states, loading, retry } = useReplay(post, active, view);
  const compare = comparable(lines);
  const comparing = choice === COMPARE;
  const pendingComparison = comparing && loading && !compare.length;
  // Never offer the primary asset's shortcuts while a comparison is loading.
  useEffect(() => {
    if (active && comparing && !loading && !compare.length) {
      setChoice(null); setState(null); expand(null);
    }
  }, [active, comparing, loading, compare.length]);
  const selected = assets.find(asset => asset.assetKey === choice) ?? assets[0];
  const shown = comparing ? compare : lines.filter(line => line.asset.assetKey === selected?.assetKey);
  const last = (shown[0]?.history.points.length ?? 1) - 1;
  const current = state && state.index <= last ? state : { index: last, playing: false };
  const pause = () => setState(value => value?.playing ? { ...value, playing: false } : value);
  useEffect(() => {
    if (!active || reduced || !last) { pause(); return; }
    if (!state?.playing) return;
    const timer = setInterval(() => setState(value => value && playback(value, 'tick', last)), 300);
    return () => clearInterval(timer);
  }, [active, reduced, last, state?.playing]);
  if (!post) return <UpdateFrame {...props} />;
  const options = assets.map(asset => ({ key: asset.assetKey, label: asset.displaySymbol || asset.symbol }));
  if (compare.length || pendingComparison) options.push({ key: COMPARE, label: 'Compare' });
  const destinations = comparing ? shown.map(line => line.asset) : selected ? [selected] : [];
  const history = pendingComparison ? 'loading' : selected && states[selected.assetKey]?.history;
  const failedActivity = shown.filter(line => states[line.asset.assetKey]?.activity === 'error')
    .map(({ asset }) => asset.displaySymbol || asset.symbol);
  return <UpdateFrame {...props}>
    <View style={{ minHeight: 44, justifyContent: 'center' }}>
      <Identity post={post} now={now} />
      {toggle ? <Bookmark toggle={toggle} saved={!!saved} /> : null}
    </View>
    <Text selectable accessibilityRole="header" style={styles.title}>{post.headline}</Text>
    <Text selectable style={styles.body}>{post.body}</Text>
    {options.length > 1 ? <SegmentedTabs value={comparing ? COMPARE : selected!.assetKey} options={options}
      onChange={key => {
        if (key === (comparing ? COMPARE : selected?.assetKey)) return;
        setChoice(key); setState(null); expand(null);
      }} /> : null}
    {assets.some(item => item.chart) ? <>
      <SegmentedTabs value={view} options={windows} onChange={key => {
        if (key === view) return;
        setView(key as Window); setState(null); expand(null);
      }} />
      {shown.length ? <InlineChart lines={shown} index={current.index} playing={current.playing} reduced={reduced}
        play={() => setState(playback(current, 'toggle', last, reduced))}
        inspect={index => setState(playback(current, index, last))} />
        : history === 'loading' ? <View accessible accessibilityLabel="Loading price history" accessibilityState={{ busy: true }}
            style={{ height: 160, borderRadius: 8, backgroundColor: c.card }} />
        : history === 'error' ? <FeedSectionState title="Price history unavailable" onRetry={retry} />
        : <Text style={styles.note}>{view === 'since' ? 'No comparable prices since this update.' : 'No complete price history for this window.'}</Text>}
      {failedActivity.length ? <FeedSectionState title={failedActivity.join(', ') + ' activity unavailable'} onRetry={retry} /> : null}
    </> : null}
    <LatestDestinations post={post} assets={destinations} active={active} pause={pause}
      comparing={comparing} expanded={expanded} onExpand={expand} />
  </UpdateFrame>;
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingVertical: 4, borderBottomColor: c.border, borderBottomWidth: 1 },
  headingText: { flex: 1, fontWeight: '700', color: c.text, fontSize: 15 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  closeText: { color: c.textDim, fontSize: 24 },
  title: { fontWeight: '700', color: c.text, fontSize: 24, lineHeight: 28, letterSpacing: -0.6 },
  section: { fontWeight: '700', fontSize: 17, color: c.text, marginTop: 8 },
  body: { color: c.text, lineHeight: 22, fontSize: 15 },
  note: { fontSize: 13, lineHeight: 19, color: c.textDim },
  link: { color: c.accent, fontSize: 15, fontWeight: '600' },
  row: { padding: 14, backgroundColor: c.card, borderRadius: 8 },
  pressed: { backgroundColor: c.lift },
});
