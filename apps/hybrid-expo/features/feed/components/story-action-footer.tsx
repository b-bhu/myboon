import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, AppState, findNodeHandle, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { FeedSheet } from './ui/FeedSheet';
import { useRouter } from 'expo-router';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { SvgXml } from 'react-native-svg';
import { useWallet } from '@/hooks/useWallet';
import { useChainSigner } from '@/features/chain/useChainSigner';
import { POLYMARKET_REQUIREMENT, POLYGON_CHAIN_ID } from '@/features/chain/chain.contract';
import { METEORA_MARK_SVG, PHOENIX_MARK_SVG, POLYMARKET_MARK_SVG } from '../../home/marketBrandAssets';
import { PACIFIC_ENV } from '../../perps/pacific.config';
import { FEED_TOKENS } from '../feed-design';
import { isCurrentStoryAsset, storyAssetKey } from '../feed-market';
import { destinationPath, type Destinations } from '../latest-destination-model';
import { fetchStoryDetail, fetchStoryItemResponse, StoryRequestError } from '../stories.api';
import {
  reviewedStoryAsset, storyTargets, type StoryAccess, type StoryActionContext, type StoryTarget,
} from '../story-action';
import { readFeed } from '../use-replay';

type Props = {
  children?: ReactNode;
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
  return <View style={styles.footer}>
    {props.children}
    <ActButton key={key} {...props} access={access} />
  </View>;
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

function ActButton(props: Props & { access: StoryAccess }) {
  const { slug, entityId, itemId, context, active, access } = props;
  const router = useRouter();
  const { height } = useWindowDimensions();
  const [visible, show] = useState(false);
  const act = useRef<View>(null);
  const [targets, setTargets] = useState<StoryTarget[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'checking'>('loading');
  const request = useRef<{ controller: AbortController; navigating: boolean } | null>(null);
  const live = useRef(false);
  const asset = reviewedStoryAsset(context);
  const enabled = !!entityId && (access.polygon || (access.solana && !!asset)) &&
    (!context || (context.entityId === entityId && context.itemId === itemId));

  const dismiss = () => {
    // A close can arrive before React commits the pending tap's status.
    if (request.current?.navigating) {
      request.current.controller.abort();
      request.current = null;
      setStatus('ready');
    }
    show(false);
    const node = act.current && findNodeHandle(act.current);
    if (node) AccessibilityInfo.setAccessibilityFocus(node);
  };

  async function refresh(choice?: StoryTarget) {
    if (!live.current || request.current || !enabled || AppState.currentState !== 'active' ||
        (choice && choice.expires <= Date.now())) return;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = { controller, navigating: !!choice };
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
      const next = data && (!context || isCurrentStoryAsset(context.link, Date.now()))
        ? storyTargets(reviewedStoryAsset(context), data, access) : [];
      setTargets(next);
      setStatus(data?.partial ? 'error' : 'ready');
      const target = choice && next.find(row => row.identity === choice.identity);
      if (target && choice && choice.expires > Date.now() && !signal.aborted && live.current && AppState.currentState === 'active') {
        router.push(target.route);
        show(false);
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
      if (!opened && request.current?.controller === controller) request.current = null;
    }
  }

  const refreshOnFocus = useRef(refresh);
  useLayoutEffect(() => { refreshOnFocus.current = refresh; });

  useLayoutEffect(() => {
    function stop() {
      live.current = false;
      request.current?.controller.abort();
      request.current = null;
    }
    function resume(state: string) {
      stop();
      live.current = active && state === 'active';
      if (live.current) void refreshOnFocus.current();
      else show(false);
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
  return <>
    <Pressable ref={act} accessibilityRole="button" accessibilityLabel="Act" accessibilityState={{ expanded: visible }}
      disabled={!active || status === 'checking'} style={styles.act} onPress={() => show(true)}>
      <Text style={styles.actLabel}>Act</Text>
    </Pressable>
    {visible ? <FeedSheet visible onClose={dismiss} detail={{ maxHeight: height * .8, toolbar:
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>{context ? 'Act on ' + context.link.symbol : 'Act'}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close actions" style={styles.close} onPress={dismiss}>
          <Text style={styles.title}>×</Text>
        </Pressable>
      </View> }}>
      <View style={styles.options}>
        {failed ? <Pressable accessibilityRole="button" accessibilityLabel="Retry actions" style={styles.action}
          onPress={() => void refresh()}><Text style={styles.retry}>Retry</Text></Pressable> : null}
        {!enabled || (!targets.length && status === 'ready') ? <Text style={styles.status}>No actions available</Text>
          : !targets.length ? <Text style={styles.status}>{failed ? 'Actions unavailable' : 'Checking actions…'}</Text>
          : targets.map(target => {
            const id = target.app;
            const detail = id === 'polymarket' || id === 'meteora' ? target.label
              : id === 'phoenix' ? asset?.symbol + '-PERP' : asset?.symbol;
            return <Pressable key={target.identity} accessibilityRole="button" disabled={busy || !active}
              accessibilityState={{ disabled: busy || !active }} accessibilityLabel={names[id] + ', ' + detail}
              style={[styles.action, busy && styles.busy]} onPress={() => void refresh(target)}>
              {id === 'swap' || id === 'spot'
                ? <MaterialIcons name={id === 'spot' ? 'show-chart' : 'swap-horiz'} color={c.accent} size={26} />
                : <SvgXml width={26} height={26} xml={brands[id]} />}
              <View style={styles.description}>
                <Text style={styles.name}>{names[id]}</Text>
                <Text style={styles.detail}>{detail}</Text>
              </View>
              <Text style={styles.title}>›</Text>
            </Pressable>;
          })}
      </View>
    </FeedSheet> : null}
  </>;
}

const styles = StyleSheet.create({
  footer: { paddingHorizontal: 16, paddingVertical: 10, gap: 8, flexDirection: 'row', alignItems: 'center', backgroundColor: c.screen },
  act: { minWidth: 102, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5,
    borderRadius: 24, borderColor: c.accent },
  actLabel: { fontSize: 19, color: c.accent, fontWeight: '800', letterSpacing: -.5 },
  options: { paddingHorizontal: 16, paddingBottom: 32 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  close: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  title: { color: c.text, fontSize: 23, fontWeight: '800', flexShrink: 1 },
  status: { fontSize: 15, color: c.textDim, paddingVertical: 16 },
  retry: { color: c.accent, fontSize: 15, fontWeight: '600' },
  action: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 73, paddingVertical: 10, paddingHorizontal: 6 },
  description: { flex: 1, gap: 2 },
  name: { color: c.text, fontSize: 17, fontWeight: '700' },
  detail: { color: c.textDim, fontSize: 14, lineHeight: 20 },
  busy: { opacity: 0.55 },
});
