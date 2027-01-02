import { allowsEntry } from '@/lib/app-availability';
import { editorialIdentities, type TimelineAsset } from '@myboon/shared/latest-updates';
import type { MarketAction } from '@myboon/shared/market-data';
import { appGroups, type CatalogEntry } from '../home/apps-catalog';
import { resolveActions } from './takeAction.routes';

type Related = { kind: 'story' | 'activity' | 'calendar'; id: string; date?: string; activityEventId?: string };
const groups = ['story', 'activity', 'calendar', 'phoenix', 'jupiter', 'pool', 'prediction'] as const;
export type Group = typeof groups[number];
export type Destinations = {
  actions: MarketAction[];
  related: Related[];
  failed: Group[];
  partial: boolean;
};
const appIds = {
  perps: 'phoenix', spot: 'spot', swap: 'swap', prediction: 'polymarket', pool: 'meteora',
} as const satisfies Record<MarketAction['kind'], CatalogEntry['id']>;

function group(action: MarketAction): Group {
  switch (action.kind) {
    case 'spot':
    case 'swap': return 'jupiter';
    case 'perps': return 'phoenix';
    default: return action.kind;
  }
}

export function destinationPath(subjectType: 'update' | 'story', id: string, assetKey?: string, retry?: Group[]) {
  return '/feed/destinations?subjectType=' + subjectType + '&subjectId=' + encodeURIComponent(id)
    + (assetKey ? '&assetId=' + encodeURIComponent(assetKey) : '')
    + (retry?.length ? '&retry=' + retry.join(',') : '');
}

// An empty successful retry removes the previous target. A missing subject invalidates everything.
export function mergeDestinations(previous: Destinations | null, next: Destinations | null, retry?: Group[]): Destinations | null {
  if (!next) return null;
  const failed = groups.filter(key => (!retry?.length || retry.includes(key)) && next.failed?.includes(key));
  const actions = Array.isArray(next.actions) ? next.actions.filter(action => action && !failed.includes(group(action))) : [];
  const related = Array.isArray(next.related) ? next.related.filter(link => link && !failed.includes(link.kind)) : [];
  if (!retry?.length || !previous) return { actions, related, failed, partial: !!next.partial || !!failed.length };
  failed.push(...previous.failed.filter(key => !retry.includes(key)));
  return {
    actions: [...previous.actions.filter(a => !retry.includes(group(a))), ...actions.filter(a => retry.includes(group(a)))],
    related: [...previous.related.filter(r => !retry.includes(r.kind)), ...related.filter(r => retry.includes(r.kind))],
    failed, partial: !!failed.length,
  };
}

export function shortcuts(asset: TimelineAsset | undefined, data: Destinations | null) {
  const targets = (data?.actions ?? []).flatMap(action => {
    if (typeof action.label !== 'string') return [];
    const [target] = resolveActions(asset, [action]);
    if (!target || !allowsEntry(appIds[action.kind])) return [];
    const identity = JSON.stringify([target.route, target.label, action.conditionId, action.endDate, action.pairMint]);
    return [{ ...target, identity, app: appIds[action.kind], group: group(action) }];
  });
  return targets.filter(target => targets.filter(item => item.app === target.app).length === 1);
}

export function orderedApps(entries = appGroups().flatMap(section => section.entries)) {
  return [...entries.filter(e => e.id === 'phoenix'), ...entries.filter(e => e.id !== 'phoenix')];
}

export function exploring(postSlug: string | undefined, asset: TimelineAsset | undefined, data: Destinations | null) {
  const links = data?.related ?? [];
  function unique(match: (link: Related) => boolean) {
    const matches = links.filter(match);
    return matches.length === 1 ? matches[0] : undefined;
  }
  const story = postSlug ? unique(link => link.kind === 'story' && link.id === postSlug) : undefined;
  const verified = asset?.mint && editorialIdentities.some(item => item.assetKey === asset.assetKey
    && item.mint === asset.mint && item.symbol === asset.symbol);
  const activity = verified ? unique(link => link.kind === 'activity' && link.id === asset?.mint
    && (link.activityEventId === undefined || (typeof link.activityEventId === 'string' && /^[a-zA-Z0-9_-]{1,180}$/.test(link.activityEventId)))) : undefined;
  const calendar = unique(link => link.kind === 'calendar' && /^backpack:(economic|earnings):[a-f0-9]{24}$/.test(link.id)
    && !!link.date && /^\d{4}-\d{2}-\d{2}$/.test(link.date) && Number.isFinite(Date.parse(link.date))
    && new Date(link.date).toISOString().slice(0, 10) === link.date);
  return [story, activity, calendar].filter((value): value is Related => !!value);
}
