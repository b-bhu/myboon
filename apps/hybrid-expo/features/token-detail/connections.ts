import { editorialIdentities, reviewedPhoenixSymbol, type TimelineUpdate } from '@myboon/shared/latest-updates';
import type { MarketAction } from '@myboon/shared/market-data';
import type { Href } from 'expo-router';
import { tokenTradeRoutes } from '../feed/takeAction.routes';
import { isTokenAddress } from './state';

export type Section = 'jupiter' | 'phoenix' | 'updates' | 'story';
export type Target = { id: string; label: string; date?: string; route: Href };
export const identityFor = (mint: string) => editorialIdentities.find(asset => asset.mint === mint);

export function connectionPath(mint: string, section: Section) {
  if (!isTokenAddress(mint)) return null;
  const key = identityFor(mint)?.assetKey;
  if (section === 'story') return key
    ? '/feed/destinations?' + new URLSearchParams({ subjectType: 'story', subjectId: key, assetId: key, retry: 'story' })
    : null;
  if (section === 'updates') return key ? '/latest-updates/by-assets?asset=' + encodeURIComponent(key) : null;
  if (section === 'phoenix' && !(key && reviewedPhoenixSymbol(key))) return null;
  return '/tokens/' + mint + '/actions?venue=' + section;
}

type Response = {
  mint?: string; venue?: string; actions?: MarketAction[];
  items?: TimelineUpdate[]; entitySlug?: string; partial?: boolean;
};

export function connections(mint: string, section: Section, response: Response | null): Target[] {
  if (!connectionPath(mint, section)) return [];
  const asset = identityFor(mint);
  if (section === 'story') {
    if (response === null) return [];
    if (response.partial !== false) throw Error('Incomplete story response');
    return asset && response.entitySlug === asset.assetKey ? [{
      id: asset.assetKey, label: asset.name + ' · Developing story',
      route: { pathname: '/story/[slug]', params: { slug: asset.assetKey } },
    }] : [];
  }
  if (section === 'updates') {
    if (!Array.isArray(response?.items)) throw Error('Updates unavailable');
    const seen = new Set<string>();
    const targets: Target[] = [];
    for (const update of response.items) {
      if (!asset || typeof update?.id !== 'string' || seen.has(update.id)
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(update.id)
        || typeof update.headline !== 'string' || !update.headline.trim()
        || !Number.isFinite(Date.parse(update.publishedAt)) || !Array.isArray(update.assets)
        || !update.assets.some(item => item?.assetKey === asset.assetKey && item.mint === mint && item.symbol === asset.symbol)) continue;
      seen.add(update.id);
      targets.push({ id: update.id, date: update.publishedAt, label: update.headline,
        route: { pathname: '/feed', params: { tab: 'Latest', updateId: update.id } } });
    }
    return targets;
  }
  if (response?.mint !== mint || response.venue !== section || !Array.isArray(response.actions))
    throw Error('Invalid venue response');
  const symbol = asset && reviewedPhoenixSymbol(asset.assetKey);
  const targets: Target[] = [];
  for (const { label, route } of tokenTradeRoutes({ address: mint, symbol: symbol ?? '' })) {
    const perp = route.pathname === '/markets/phoenix/[symbol]';
    if ((section === 'phoenix') !== perp) continue;
    const id = label.toLowerCase();
    const matches = response.actions.filter(item => item?.kind === id);
    const [item] = matches;
    if (matches.length !== 1 || item.id != null || item.pairMint != null || item.conditionId != null || item.endDate != null) continue;
    if (perp ? !symbol || item.symbol !== route.params.symbol || item.mint != null
      : item.mint !== mint || item.symbol != null) continue;
    targets.push({ id, route, label: perp ? symbol + ' perpetual · Phoenix' : label + ' · Jupiter' });
  }
  return targets;
}

export function stillAvailable(target: Target, rows: Target[]) {
  return rows.find(row => row.id === target.id && JSON.stringify(row.route) === JSON.stringify(target.route));
}
