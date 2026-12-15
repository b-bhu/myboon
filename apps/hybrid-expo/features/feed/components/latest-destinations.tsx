import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { SvgXml } from 'react-native-svg';
import type { TimelineAsset, TimelineUpdate } from '@myboon/shared/latest-updates';
import {
  KAMINO_MARK_SVG, METEORA_MARK_SVG, ORCA_MARK_SVG,
  PHOENIX_MARK_SVG, POLYMARKET_MARK_SVG, RAYDIUM_MARK_SVG,
} from '../../home/marketBrandAssets';
import { FEED_TOKENS } from '../feed-design';
import { storyHref } from '../feed-stories';
import {
  destinationPath, exploring, mergeDestinations, orderedApps, shortcuts, type Destinations, type Group,
} from '../latest-destination-model';
import { sampleTimeline } from '../timeline';
import { readFeed } from '../use-replay';
import { FeedSectionState } from './feed-section-state';

const c = FEED_TOKENS.colors;
const marks = {
  phoenix: PHOENIX_MARK_SVG, polymarket: POLYMARKET_MARK_SVG, meteora: METEORA_MARK_SVG,
  orca: ORCA_MARK_SVG, raydium: RAYDIUM_MARK_SVG, kamino: KAMINO_MARK_SVG,
};

type StoryReturn = { returnStorySlug?: string; onReturnStory?: () => void };

type Props = StoryReturn & {
  post: TimelineUpdate; assets: TimelineAsset[]; active: boolean; pause: () => void;
  comparing: boolean; expanded: string | null; onExpand: (key: string | null) => void;
};

export function LatestDestinations({ post, assets, active, pause, comparing, expanded, onExpand, returnStorySlug, onReturnStory }: Props) {
  const selected = comparing ? assets.find(a => a.assetKey === expanded) : assets[0];
  return <View style={styles.section}>
    <Text accessibilityRole="header" style={styles.heading}>Take action</Text>
    {comparing ? assets.map(asset => {
      const open = selected === asset;
      return <Pressable key={asset.assetKey} accessibilityRole="button" accessibilityState={{ expanded: open }}
        accessibilityLabel={'Act on ' + asset.name} style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        onPress={() => onExpand(open ? null : asset.assetKey)}>
        <Text style={styles.link}>Act · {asset.name}</Text>
        <Text style={styles.link}>{open ? '−' : '+'}</Text>
      </Pressable>;
    }) : null}
    <Targets key={JSON.stringify([post.id, selected?.assetKey])}
      subjectType="update" id={post.id} postSlug={post.entitySlug} name={post.entityName} asset={selected}
      active={active} pause={pause} returnStorySlug={returnStorySlug} onReturnStory={onReturnStory} />
  </View>;
}

type StoryProps = { slug: string; name: string; asset?: TimelineAsset; active: boolean };

export function StoryDestinations({ slug, name, asset, active }: StoryProps) {
  return <View style={styles.section}>
    <Text accessibilityRole="header" style={styles.heading}>Take action</Text>
    <Targets key={JSON.stringify([slug, asset?.assetKey])}
      subjectType="story" id={slug} name={name} asset={asset} active={active} />
  </View>;
}

function Targets({ subjectType, id, postSlug, name, asset, active, pause, returnStorySlug, onReturnStory }: StoryReturn & {
  subjectType: 'story' | 'update'; id: string; postSlug?: string; name: string;
  asset?: TimelineAsset; active: boolean; pause?: () => void;
}) {
  const router = useRouter();
  const enabled = subjectType === 'story' || !!returnStorySlug || !sampleTimeline;
  const [loading, setLoading] = useState(enabled);
  const [retrying, setRetrying] = useState(false);
  const [height, setHeight] = useState(0);
  const assetKey = asset?.assetKey;
  const [data, setData] = useState<Destinations | null>(null);
  const [error, setError] = useState(false);
  const [notice, setNotice] = useState('');
  const [checking, setChecking] = useState<Group | null>(null);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async (previous: Destinations | null, retry?: Group[], isRetry = false) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setRetrying(isRetry);
    setNotice('');
    setChecking(retry?.length === 1 ? retry[0]! : null);
    try {
      const result = await readFeed<Destinations>(destinationPath(subjectType, id, assetKey, retry), controller.signal);
      if (controller.signal.aborted) return;
      const next = mergeDestinations(previous, result, retry);
      setData(next);
      setError(!!next?.partial);
      return next;
    } catch {
      if (!controller.signal.aborted) {
        // A failed single-group recheck must not remove other working destinations.
        setData(mergeDestinations(previous, { actions: [], related: [], failed: retry ?? [], partial: true }, retry));
        setError(true);
      }
    } finally {
      if (!controller.signal.aborted) {
        setChecking(null);
        setLoading(false);
        setRetrying(false);
      }
    }
  }, [subjectType, id, assetKey]);

  useLayoutEffect(() => {
    if (!enabled) return;
    setLoading(true);
    setData(null);
    setError(false);
    setNotice('');
    if (active) void load(null);
    return () => request.current?.abort();
  }, [active, enabled, load]);

  const prediction = data?.actions.find(a => a.kind === 'prediction')?.endDate;
  useEffect(() => {
    if (!prediction || !Number.isFinite(Date.parse(prediction))) return;
    let timer: ReturnType<typeof setTimeout>;
    function expire() {
      const remaining = Date.parse(prediction!) - Date.now();
      if (remaining > 0) timer = setTimeout(expire, Math.min(remaining, 2_147_483_647));
      else setData(previous => previous && { ...previous, actions: previous.actions.filter(a => a.kind !== 'prediction') });
    }
    expire();
    return () => clearTimeout(timer);
  }, [prediction]);

  async function navigate(push: () => void, check?: { group: Group; valid: (next: Destinations | null) => boolean }) {
    if (!active) return;
    pause?.();
    if (check) {
      const pending = load(data, [check.group]);
      const controller = request.current;
      const next = await pending;
      if (controller?.signal.aborted) return;
      if (next === undefined || next?.failed.includes(check.group)) return;
      if (!check.valid(next)) {
        setNotice('This destination is no longer available.');
        return;
      }
    }
    if (!loading) request.current?.abort();
    setChecking(null);
    setRetrying(false);
    try { push(); } catch { setNotice('Could not open. Tap again to retry.'); }
  }

  const apps = orderedApps();
  const exact = shortcuts(asset, data).filter(item => apps.some(app => app.id === item.app));
  const related = exploring(postSlug, asset, data);
  // Preserve scroll position while refreshing without leaving old links actionable.
  return <View style={[styles.section, loading && { minHeight: height }]}
    onLayout={event => { if (!loading) setHeight(event.nativeEvent.layout.height); }}>
    <ScrollView style={styles.scroller} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
      {apps.map(entry => {
        const target = exact.find(item => item.app === entry.id);
        const readOnly = entry.purpose.includes('Read only');
        const busy = target?.group === checking;
        const label = target ? target.label + ' · ' + entry.name : 'Open ' + entry.name + (readOnly ? ' · Read only' : '');
        // A disappearing shortcut must cancel an in-progress press, never turn it into an app launch.
        return <Pressable key={target?.identity ?? entry.id} accessibilityRole="button" accessibilityLabel={label}
          accessibilityState={{ busy }} disabled={!active || busy}
          style={({ pressed }) => [styles.app, target && styles.exact, (pressed || busy) && styles.pressed]}
          onPress={() => target
            ? navigate(() => router.push(target.route), {
                group: target.group, valid: next => shortcuts(asset, next).some(item => item.identity === target.identity),
              })
            : navigate(() => router.push(entry.route === 'swap' ? '/swap' : entry.route))}>
          {entry.id === 'spot' || entry.id === 'swap'
            ? <MaterialIcons name={entry.id === 'spot' ? 'show-chart' : 'swap-horiz'} color={c.accent} size={25} />
            : <SvgXml xml={marks[entry.id]} width={24} height={24} />}
          <Text style={[styles.caption, target && styles.highlight]}>{busy ? 'Checking…' : entry.name}</Text>
          <Text style={[styles.caption, target && styles.highlight]}>
            {target ? (target.group === 'prediction' ? 'Question' : asset?.symbol) : readOnly ? 'Read only' : 'Open app'}
          </Text>
        </Pressable>;
      })}
    </ScrollView>
    {loading ? <Text accessibilityLiveRegion="polite" style={styles.detail}>Checking shortcuts…</Text> : null}
    {exact.filter(item => item.group === 'prediction' || item.group === 'pool').map(item =>
      <Text key={item.app} style={styles.detail}>{item.label}</Text>)}
    {related.length ? <Text accessibilityRole="header" style={styles.heading}>Continue exploring</Text> : null}
    {related.map(link => {
      const label = link.kind === 'story' ? name + ' · Developing story'
        : link.kind === 'activity' ? asset?.name + ' · Activity' : 'Calendar · ' + link.date;
      return <Pressable key={JSON.stringify([link.kind, link.id, link.date, link.activityEventId])} accessibilityRole="link" accessibilityLabel={label}
        accessibilityState={{ busy: checking === link.kind }} disabled={!active || checking === link.kind}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        onPress={() => navigate(() => {
          if (link.kind === 'story') {
            if (link.id === returnStorySlug && onReturnStory) onReturnStory();
            else router.push(storyHref(link.id));
          } else if (link.kind === 'activity') router.push({ pathname: '/feed', params: {
            tab: 'Activity', mint: link.id, ...(link.activityEventId ? { activityEventId: link.activityEventId } : {}),
          } });
          else router.push({ pathname: '/feed', params: { tab: 'Calendar', eventId: link.id, day: link.date } });
        }, {
          group: link.kind, valid: next => exploring(postSlug, asset, next)
            .some(item => item.kind === link.kind && item.id === link.id && item.date === link.date && item.activityEventId === link.activityEventId),
        })}>
        <Text style={styles.link}>{label}{checking === link.kind ? ' · Checking…' : '  ›'}</Text>
      </Pressable>;
    })}
    {notice ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{notice}</Text> : null}
    {error ? <FeedSectionState title="Some destinations unavailable" loading={retrying}
      onRetry={retrying ? undefined : () => void load(data, data?.failed, true)} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: 6 },
  heading: { fontWeight: '700', fontSize: 17, color: c.text, marginTop: 8 },
  scroller: { flexGrow: 0 },
  strip: { gap: 6, paddingVertical: 4 },
  app: { minWidth: 58, minHeight: 44, padding: 6, gap: 3, alignItems: 'center', backgroundColor: c.card,
    borderRadius: 8, borderWidth: 1, borderColor: c.border },
  exact: { borderColor: c.accent, backgroundColor: c.lift },
  caption: { color: c.textDim, fontSize: 11 },
  highlight: { color: c.accent, fontWeight: '700' },
  detail: { color: c.textDim, fontSize: 13 },
  link: { color: c.accent, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44,
    padding: 12, backgroundColor: c.card, borderRadius: 8 },
  pressed: { opacity: 0.65 },
});
