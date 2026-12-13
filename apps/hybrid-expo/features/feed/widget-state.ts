import { alertRoute } from './alerts';

export type WidgetMode = 'Latest' | 'Calendar' | 'Activity';
export function widgetTarget(input: Record<string, unknown>, now = Date.now()) {
  const tab: WidgetMode = input.tab === 'Calendar' || input.tab === 'Activity' ? input.tab : 'Latest';
  const observed = Number(input.observed);
  const ttl = tab === 'Latest' ? 86400000 : 3600000;
  if (input.status === 'offline' || input.status === 'withdrawn' || !Number.isFinite(observed) ||
      observed > now || now - observed > ttl) return { tab };
  const route = alertRoute({ ...input, kind: tab.toLowerCase() });
  return typeof route === 'string' ? { tab } : { tab, ...route.params };
}
