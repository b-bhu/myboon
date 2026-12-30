import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { SvgXml } from 'react-native-svg';
import { useWallet } from '@/hooks/useWallet';
import { useChainSigner } from '@/features/chain/useChainSigner';
import { POLYMARKET_REQUIREMENT, POLYGON_CHAIN_ID } from '@/features/chain/chain.contract';
import { METEORA_MARK_SVG, PHOENIX_MARK_SVG, POLYMARKET_MARK_SVG } from '../../home/marketBrandAssets';
import { PACIFIC_ENV } from '../../perps/pacific.config';
import { FEED_TOKENS } from '../feed-design';
import { storyAssetKey } from '../feed-market';
import { destinationPath, type Destinations } from '../latest-destination-model';
import { fetchStoryDetail, fetchStoryItemResponse, StoryRequestError } from '../stories.api';
import {
  reviewedStoryAsset, storyTargets, type StoryAccess, type StoryActionContext, type StoryTarget,
} from '../story-action';
import { readFeed } from '../use-replay';

type Props = {
  slug: string; entityId: string; itemId?: string; context?: StoryActionContext;
  active: boolean; revision: number;
};

const brands = { phoenix: PHOENIX_MARK_SVG, polymarket: POLYMARKET_MARK_SVG, meteora: METEORA_MARK_SVG };
const names = { phoenix: 'Phoenix', polymarket: 'Polymarket', meteora: 'Meteora', swap: 'Swap', spot: 'Spot' };
const c = FEED_TOKENS.colors;

export function StoryActionFooter(props: Props) {
  const wallet = useWallet();
  const polygon = useChainSigner(POLYMARKET_REQUIREMENT);
  const account = polygon.signer?.descriptor;
  const access = {
    solana: !!(PACIFIC_ENV === 'mainnet' && !wallet.isPreparing && wallet.connected && wallet.address &&
      wallet.sessionKey === wallet.source + ':' + wallet.address),
    polygon: !!(polygon.status === 'ready' && polygon.privyOwner && account?.address &&
      account.chain === 'evm' && account.chainId === POLYGON_CHAIN_ID && account.canSignTypedData),
  };
  // Discard pending taps synchronously on a change of account, report or
  // instrument. The report list itself stays mounted when a venue opens.
  const key = JSON.stringify([props.slug, props.entityId, props.itemId, props.context, props.revision,
    wallet.sessionKey, polygon.privyOwner, account?.address, access]);
  return <ActionStrip key={key} {...props} access={access} />;
}

async function stillPublic({ slug, entityId, itemId, context }: Props, signal: AbortSignal) {
  // The destination service checks legacy coin ownership. It cannot tell if
  // a registry UUID was displaced or this exact report was withdrawn.
  const current = itemId ? await fetchStoryItemResponse(slug, entityId, itemId, signal)
    : (await fetchStoryDetail(slug, 1, 0, { signal })).story;
  if (!('item' in current) && (current.entityId !== entityId || current.storySlug !== slug)) return false;
  if (!context) return true;
  const link = current.currentAssets?.find(row => storyAssetKey(row) === context.selectionKey);
  if (!link || link.symbol !== context.link.symbol) return false;
  const selected = context.link;
  if (link.role === 'primary') return selected.role === 'primary';
  // An identical instrument may have been reattached for another event
  // or given an earlier deadline. Only the original grant can be tapped.
  return selected.role === 'secondary' && link.sourceItemId === selected.sourceItemId &&
    link.observedAt === selected.observedAt && link.expiresAt === selected.expiresAt;
}

function ActionStrip(props: Props & { access: StoryAccess }) {
  const { slug, entityId, itemId, context, active, access } = props;
  const router = useRouter();
  const [targets, setTargets] = useState<StoryTarget[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'checking'>('loading');
  const request = useRef<AbortController | null>(null);
  const live = useRef(false);
  const asset = reviewedStoryAsset(context);
  const enabled = !!entityId && (access.polygon || (access.solana && !!asset)) &&
    (!context || (context.entityId === entityId && context.itemId === itemId));

  async function refresh(choice?: StoryTarget) {
    if (!live.current || request.current || !enabled || AppState.currentState !== 'active' ||
        (choice && choice.expires <= Date.now())) return;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setStatus(choice ? 'checking' : 'loading');
    let opened = false;
    try {
      if (choice && !(await stillPublic(props, signal))) {
        if (!signal.aborted) { setTargets([]); setStatus('ready'); }
        return;
      }
      if (signal.aborted) return;
      const path = destinationPath('story', slug, asset?.assetKey, ['jupiter', 'phoenix', 'pool', 'prediction']);
      const data = await readFeed<Destinations & { entitySlug: string; asOf: string }>(path, signal);
      if (signal.aborted) return;
      if (data && (data.entitySlug !== slug || !Array.isArray(data.actions) || !Array.isArray(data.failed) ||
          typeof data.partial !== 'boolean' || typeof data.asOf !== 'string' ||
          !Number.isFinite(Date.parse(data.asOf)) || Math.abs(Date.now() - Date.parse(data.asOf)) > 60_000)) {
        throw new Error('Invalid action response');
      }
      const next = data ? storyTargets(reviewedStoryAsset(context), data, access) : [];
      setTargets(next);
      setStatus(data?.partial ? 'error' : 'ready');
      const target = choice && next.find(row => row.identity === choice.identity);
      if (target && !signal.aborted && live.current && AppState.currentState === 'active') {
        router.push(target.route);
        opened = true; // Keep the lock until the screen loses focus.
        setStatus('checking');
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof StoryRequestError && [404, 410].includes(error.status)) {
        setTargets([]);
        setStatus('ready');
      } else setStatus('error');
    } finally {
      if (!opened && request.current === controller) request.current = null;
    }
  }

  useLayoutEffect(() => {
    function stop() {
      live.current = false;
      request.current?.abort();
      request.current = null;
    }
    function resume(state: string) {
      stop();
      live.current = active && state === 'active';
      if (live.current) void refresh();
    }
    resume(AppState.currentState);
    const sub = AppState.addEventListener('change', resume);
    return () => { stop(); sub.remove(); };
    // The keyed parent remounts on any other change to the action scope.
  }, [active, enabled]);

  useEffect(() => {
    const until = Math.min(...targets.map(t => t.expires));
    if (!Number.isFinite(until)) return;
    const timer = setTimeout(() => setTargets(rows => rows.filter(t => t.expires > Date.now())),
      Math.min(Math.max(0, until - Date.now()), 2_147_483_647));
    return () => clearTimeout(timer);
  }, [targets]);

  const busy = status === 'loading' || status === 'checking';
  const failed = enabled && status === 'error';
  return <View style={styles.footer}>
    <View style={styles.heading}>
      <Text accessibilityRole="header" style={styles.title}>Take action</Text>
      {failed ? <Pressable accessibilityRole="button" accessibilityLabel="Retry actions"
        hitSlop={10} onPress={() => void refresh()}><Text style={styles.retry}>Retry</Text></Pressable> : null}
    </View>
    {!enabled || (!targets.length && status === 'ready') ? <Text style={styles.status}>No actions available</Text>
      : !targets.length ? <Text style={styles.status}>{failed ? 'Actions unavailable' : 'Checking actions…'}</Text>
      : <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.scroller}
        contentContainerStyle={styles.row}>
        {targets.map(target => {
          const id = target.app;
          const detail = id === 'polymarket' || id === 'meteora' ? target.label
            : id === 'phoenix' ? asset?.symbol + '-PERP' : asset?.symbol;
          return <Pressable key={target.identity} accessibilityRole="button" disabled={busy || !active}
            accessibilityState={{ disabled: busy || !active }} accessibilityLabel={names[id] + ', ' + detail}
            style={[styles.action, busy && styles.busy]} onPress={() => void refresh(target)}>
            {id === 'swap' || id === 'spot'
              ? <MaterialIcons name={id === 'spot' ? 'show-chart' : 'swap-horiz'} color={c.accent} size={21} />
              : <SvgXml width={21} height={21} xml={brands[id]} />}
            <View style={styles.description}>
              <Text style={styles.name}>{names[id]}</Text>
              <Text style={styles.detail} numberOfLines={1}>{detail}</Text>
            </View>
          </Pressable>;
        })}
      </ScrollView>}
  </View>;
}

const styles = StyleSheet.create({
  footer: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, gap: 8, minHeight: 98,
    borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.border, backgroundColor: c.ground },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: c.text, fontSize: 16, fontWeight: '700' },
  status: { fontSize: 14, color: c.textDim, paddingVertical: 10 },
  retry: { color: c.accent, fontSize: 14, fontWeight: '600' },
  scroller: { flexGrow: 0 },
  row: { gap: 8 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 50,
    paddingHorizontal: 12, paddingVertical: 6, backgroundColor: c.card, borderRadius: 8 },
  description: { gap: 2, maxWidth: 160 },
  name: { fontSize: 14, fontWeight: '600', color: c.text },
  detail: { fontSize: 12, color: c.textDim },
  busy: { opacity: 0.55 },
});
