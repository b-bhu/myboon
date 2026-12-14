import { useCallback, useEffect, useRef, useState } from 'react';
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

type Props = {
  post: TimelineUpdate; assets: TimelineAsset[]; active: boolean; pause: () => void;
  comparing: boolean; expanded: string | null; onExpand: (key: string | null) => void;
};

export function LatestDestinations({ post, assets, active, pause, comparing, expanded, onExpand }: Props) {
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
    <Targets key={JSON.stringify([post.id, selected?.assetKey])} post={post} asset={selected} active={active} pause={pause} />
  </View>;
}

function Targets({ post, asset, active, pause }: Pick<Props, 'post' | 'active' | 'pause'> & { asset?: TimelineAsset }) {
  const router = useRouter();
  const [data, setData] = useState<Destinations | null>(null);
  const [error, setError] = useState(false);
  const [notice, setNotice] = useState('');
  const [checking, setChecking] = useState<Group | null>(null);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async (previous: Destinations | null, retry?: Group[]) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setNotice('');
    setChecking(retry?.length === 1 ? retry[0]! : null);
    try {
      const result = await readFeed<Destinations>(destinationPath(post.id, asset, retry), controller.signal);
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
      if (!controller.signal.aborted) setChecking(null);
    }
  }, [post.id, asset]);

  useEffect(() => {
    if (active && !sampleTimeline) void load(null);
    return () => { request.current?.abort(); setData(null); };
  }, [active, load]);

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
    pause();
    if (check) {
      const next = await load(data, [check.group]);
      if (next === undefined || next?.failed.includes(check.group)) return;
      if (!check.valid(next)) {
        setNotice('This destination is no longer available.');
        return;
      }
    }
    request.current?.abort();
    setChecking(null);
    try { push(); } catch { setNotice('Could not open. Tap again to retry.'); }
  }

  const apps = orderedApps();
  const exact = shortcuts(asset, data).filter(item => apps.some(app => app.id === item.app));
  const related = exploring(post.entitySlug, asset, data);
  return <>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
      {apps.map(entry => {
        const target = exact.find(item => item.app === entry.id);
        const readOnly = entry.purpose.includes('Read only');
        const busy = target?.group === checking;
        const label = target ? target.label + ' · ' + entry.name : 'Open ' + entry.name + (readOnly ? ' · Read only' : '');
        return <Pressable key={entry.id} accessibilityRole="button" accessibilityLabel={label}
          accessibilityState={{ busy }} disabled={busy}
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
          {target || readOnly ? <Text style={[styles.caption, target && styles.highlight]}>
            {target ? (target.group === 'prediction' ? 'Question' : asset?.symbol) : 'Read only'}
          </Text> : null}
        </Pressable>;
      })}
    </ScrollView>
    {exact.filter(item => item.group === 'prediction' || item.group === 'pool').map(item =>
      <Text key={item.app} style={styles.detail}>{item.label}</Text>)}
    {related.length ? <Text accessibilityRole="header" style={styles.heading}>Continue exploring</Text> : null}
    {related.map(link => {
      const label = link.kind === 'story' ? post.entityName + ' · Developing story'
        : link.kind === 'activity' ? asset?.name + ' · Activity' : 'Calendar · ' + link.date;
      return <Pressable key={link.kind} accessibilityRole="link" accessibilityLabel={label}
        accessibilityState={{ busy: checking === link.kind }} disabled={checking === link.kind}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        onPress={() => navigate(() => {
          if (link.kind === 'story') router.push(storyHref(link.id));
          else if (link.kind === 'activity') router.push({ pathname: '/feed', params: { tab: 'Activity', mint: link.id } });
          else router.push({ pathname: '/feed', params: { tab: 'Calendar', eventId: link.id, day: link.date } });
        }, {
          group: link.kind, valid: next => exploring(post.entitySlug, asset, next)
            .some(item => item.kind === link.kind && item.id === link.id && item.date === link.date),
        })}>
        <Text style={styles.link}>{label}{checking === link.kind ? ' · Checking…' : '  ›'}</Text>
      </Pressable>;
    })}
    {notice ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{notice}</Text> : null}
    {error ? <FeedSectionState title="Some destinations unavailable" onRetry={() => void load(data, data?.failed)} /> : null}
  </>;
}

const styles = StyleSheet.create({
  section: { gap: 6 },
  heading: { fontWeight: '700', fontSize: 17, color: c.text, marginTop: 8 },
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
