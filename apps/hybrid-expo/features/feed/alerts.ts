import type { AlertPreferences } from '@myboon/shared/notifications';
import { storyHref } from './feed-stories';

export const defaults: AlertPreferences = { activity: false, stories: false, entities: [] };

export function alertRoute(value: Record<string, unknown>) {
  const { kind, slug, eventId, day, mint, updateId } = value;
  if (kind === 'calendar' && typeof eventId === 'string' && /^backpack:(earnings|economic):[a-f0-9]{24}$/.test(eventId)
    && typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day))
    return { pathname: '/feed' as const, params: { tab: 'Calendar', eventId, day } };
  if (kind === 'story' && typeof slug === 'string' && /^[a-z0-9-]{1,128}$/.test(slug)) return storyHref(slug);
  if (kind === 'latest' && typeof updateId === 'string' && /^[a-f0-9-]{36}$/.test(updateId))
    return { pathname: '/feed' as const, params: { updateId } };
  if (kind === 'activity' && typeof mint === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint))
    return { pathname: '/feed' as const, params: { tab: 'Activity', mint } };
  return '/feed' as const;
}

export function togglePreference(current: AlertPreferences, entity?: string): AlertPreferences {
  if (!entity) return { ...current, activity: !current.activity };
  const entities = current.entities.includes(entity) ? current.entities.filter(key => key !== entity) : [...current.entities, entity];
  return { ...current, entities, stories: entities.length > 0 };
}
