import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { SvgXml } from 'react-native-svg';
import type { ActivityEvent } from '@myboon/shared/activity-engine';
import { editorialIdentities, reviewedPhoenixSymbol, type TimelineUpdate } from '@myboon/shared/latest-updates';
import type { MarketAction } from '@myboon/shared/market-data';
import { assertSolanaAddress } from '@myboon/shared/meteora/data-validation';
import {
  KAMINO_MARK_SVG, METEORA_MARK_SVG, ORCA_MARK_SVG,
  PHOENIX_MARK_SVG, POLYMARKET_MARK_SVG, RAYDIUM_MARK_SVG,
} from '../../home/marketBrandAssets';
import { orderedApps } from '../latest-destination-model';
import { tokenTradeRoutes } from '../takeAction.routes';
import { FEED_TOKENS } from '../feed-design';
import { storyHref } from '../feed-stories';
import { readFeed } from '../use-replay';

const c = FEED_TOKENS.colors;
const marks = {
  phoenix: PHOENIX_MARK_SVG, polymarket: POLYMARKET_MARK_SVG, meteora: METEORA_MARK_SVG,
  orca: ORCA_MARK_SVG, raydium: RAYDIUM_MARK_SVG, kamino: KAMINO_MARK_SVG,
};
const apps = orderedApps();
const updateId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

type Result = {
  eventId: string; mint: string; actions: MarketAction[]; update: TimelineUpdate | null;
  story: { slug: string; name: string } | null; partial: boolean;
};
type Target = { key: string; label: string; route: Href };
type Context = { targets: Target[]; partial: boolean };

async function resolve(id: string, mint: string, signal: AbortSignal): Promise<Context> {
  const data = await readFeed<Result>('/market/activity/events/' + id + '/context', signal);
  if (!data || data.eventId !== id || data.mint !== mint || !Array.isArray(data.actions)
    || typeof data.partial !== 'boolean') throw Error('Context unavailable');

  const targets: Target[] = [];
  const asset = editorialIdentities.find(item => item.mint === mint);
  // Only the reviewed mint can supply a Phoenix symbol. Never infer it from the event ticker.
  const symbol = asset && reviewedPhoenixSymbol(asset.assetKey);
  const routes = tokenTradeRoutes({ address: mint, symbol: symbol ?? '' });
  for (const { label, route } of routes) {
    const kind = label.toLowerCase();
    const matches = data.actions.filter(action => action?.kind === kind);
    if (matches.length !== 1) continue;
    const [action] = matches;
    if (!text(action.label) || action.id != null || action.pairMint != null || action.conditionId != null || action.endDate != null) continue;
    if (route.pathname === '/markets/phoenix/[symbol]') {
      if (!symbol || action.symbol !== route.params.symbol || action.mint != null) continue;
    } else if (action.mint !== mint || action.symbol != null) continue;
    targets.push({ key: kind === 'perps' ? 'phoenix' : kind, label: action.label, route });
  }

  const { update, story } = data;
  if (asset) {
    const attached = update && text(update.id) && updateId.test(update.id) && text(update.headline)
      && Array.isArray(update.assets) && update.assets.some(item =>
        item?.assetKey === asset.assetKey && item.mint === mint && item.symbol === asset.symbol);
    if (attached) targets.push({ key: 'update', label: update.headline,
      route: { pathname: '/feed', params: { tab: 'Latest', updateId: update.id } } });
    const slug = update === null ? asset.assetKey : attached ? update.entitySlug : null;
    if (story && text(story.name) && text(slug) && /^[a-z0-9][a-z0-9-]*$/.test(slug) && story.slug === slug) {
      targets.push({ key: 'story', label: story.name, route: storyHref(slug) });
    }
  }
  return { targets, partial: data.partial };
}

export function ActivityContext({ event }: { event: ActivityEvent }) {
  const { id, mint } = event;
  if (!/^[a-zA-Z0-9_-]{1,180}$/.test(id) || typeof mint !== 'string' || mint.length > 44) return null;
  try { assertSolanaAddress(mint, 'mint'); } catch { return null; }
  return <ContextLinks key={id + ':' + mint} id={id} mint={mint}
    symbol={editorialIdentities.find(item => item.mint === mint)?.symbol ?? event.symbol} />;
}

function ContextLinks({ id, mint, symbol }: { id: string; mint: string; symbol?: string }) {
  const router = useRouter();
  const request = useRef<AbortController | null>(null);
  const [context, set] = useState<Context>();
  const [checking, check] = useState('initial');
  const [notice, notify] = useState('');


  function push(route: Href) {
    try { router.push(route); } catch { notify('Couldn’t open this destination.'); }
  }
  async function load(target?: Target) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    check(target?.key ?? 'initial');
    notify('');
    try {
      const next = await resolve(id, mint, controller.signal);
      if (controller.signal.aborted) return;
      set(next);
      if (target) {
        const match = next.targets.find(item => item.key === target.key && item.label === target.label
          && JSON.stringify(item.route) === JSON.stringify(target.route));
        if (match) push(match.route);
        else notify('This destination is no longer available.');
      }
    } catch {
      if (controller.signal.aborted) return;
      set(undefined);
      notify('Couldn’t verify destinations.');
    } finally {
      if (request.current === controller) {
        request.current = null;
        check('');
      }
    }
  }
  useEffect(() => {
    void load();
    return () => {
      request.current?.abort();
      request.current = null;
    };
    // ContextLinks is keyed by both event and mint. Only an explicit retry or tap rechecks it.
  }, []);

  return <View style={s.section}>
    <Text accessibilityRole="header" style={s.heading}>Take action</Text>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.strip}>
      {apps.map(app => {
        const target = context?.targets.find(item => item.key === app.id);
        const busy = checking === app.id;
        const readOnly = app.purpose.includes('Read only');
        const label = target ? target.label + ' · ' + app.name : 'Open ' + app.name + (readOnly ? ' · Read only' : '');
        return <Pressable key={app.id} accessibilityRole="button" accessibilityLabel={label}
          disabled={!!checking} accessibilityState={{ busy, disabled: !!checking }}
          style={[s.app, target && s.exact]}
          onPress={() => target ? void load(target) : push(app.route === 'swap' ? '/swap' : app.route)}>
          {app.id === 'spot' || app.id === 'swap'
            ? <MaterialIcons name={app.id === 'spot' ? 'show-chart' : 'swap-horiz'} color={c.accent} size={25} />
            : <SvgXml xml={marks[app.id]} width={24} height={24} />}
          <Text style={[s.caption, target && s.highlight]}>{busy ? 'Checking…' : app.name}</Text>
          <Text style={[s.caption, target && s.highlight]}>{target ? symbol || 'Token' : readOnly ? 'Read only' : 'Open app'}</Text>
        </Pressable>;
      })}
    </ScrollView>
    {checking === 'initial' && <Text style={s.detail}>Checking shortcuts…</Text>}
    {context?.targets.filter(t => t.key === 'update' || t.key === 'story').map(target =>
      <Pressable key={target.key} accessibilityRole="link" disabled={!!checking} style={s.link}
        onPress={() => void load(target)}>
        <Text style={s.detail}>{checking === target.key ? 'Checking…' : target.key === 'update' ? 'Related update' : 'Developing story'}</Text>
        <Text style={s.highlight}>{target.label}  ›</Text>
      </Pressable>)}
    {(notice || context?.partial) && <Pressable accessibilityRole="button" disabled={!!checking}
      onPress={() => void load()} style={s.link}>
      <Text accessibilityLiveRegion="polite" style={s.detail}>{notice || 'Some destinations unavailable.'}</Text>
      <Text style={s.highlight}>Retry</Text>
    </Pressable>}
  </View>;
}

const s = StyleSheet.create({
  section: { gap: 6 },
  heading: { fontWeight: '700', fontSize: 17, color: c.text },
  strip: { gap: 6, paddingVertical: 4 },
  app: { minWidth: 58, minHeight: 44, padding: 6, gap: 3, alignItems: 'center', backgroundColor: c.card,
    borderRadius: 8, borderWidth: 1, borderColor: c.border },
  exact: { borderColor: c.accent, backgroundColor: c.lift },
  caption: { color: c.textDim, fontSize: 11 },
  highlight: { color: c.accent, fontWeight: '700' },
  detail: { color: c.textDim, fontSize: 13 },
  link: { minHeight: 44, gap: 4, padding: 12, backgroundColor: c.card, borderRadius: 8 },
});
