import type { AlertPreferences } from '@myboon/shared/notifications';
import { storyHref } from './feed-stories';
import { isTokenAddress } from '../token-detail/state';

export const defaults: AlertPreferences = { activity: false, stories: false, entities: [] };

export function alertRoute(value: Record<string, unknown>) {
  const { kind, slug, eventId, day, mint, updateId, activityEventId } = value;
  if (kind === 'price' && (value.asset === 'BTC' || value.asset === 'SOL'))
    return storyHref(value.asset === 'BTC' ? 'bitcoin' : 'solana');
  if (kind === 'calendar' && typeof eventId === 'string' && /^backpack:(earnings|economic):[a-f0-9]{24}$/.test(eventId)
    && typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day)
    && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day)
    return { pathname: '/feed' as const, params: { tab: 'Calendar', eventId, day } };
  if (kind === 'story' && typeof slug === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/.test(slug)) return storyHref(slug);
  if (kind === 'latest' && typeof updateId === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(updateId))
    return { pathname: '/feed' as const, params: { tab: 'Latest', updateId } };
  if (kind === 'activity') {
    const tab = 'Activity';
    if (typeof activityEventId === 'string' && /^[a-zA-Z0-9_-]{1,180}$/.test(activityEventId)
      && (mint === undefined || isTokenAddress(mint)))
      return { pathname: '/feed' as const, params: { tab, activityEventId, ...(mint ? { mint } : {}) } };
    return { pathname: '/feed' as const, params: { tab } };
  }
  return '/feed' as const;
}

export function togglePreference(current: AlertPreferences, entity?: string): AlertPreferences {
  if (!entity) return { ...current, activity: !current.activity };
  const entities = current.entities.includes(entity) ? current.entities.filter(key => key !== entity) : [...current.entities, entity];
  return { ...current, entities, stories: entities.length > 0 };
}
