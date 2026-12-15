import { alertRoute } from './alerts';
import { localDateKey } from './feed-calendar';

export type WidgetMode = 'Latest' | 'Calendar' | 'Activity';

function timestamp(value: unknown) {
  return typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)) ? Number(value) : NaN;
}

export function widgetTarget(input: Record<string, unknown>, now = Date.now()) {
  const tab: WidgetMode = input.tab === 'Calendar' || input.tab === 'Activity' ? input.tab : 'Latest';
  const observed = timestamp(input.observed);
  const ttl = tab === 'Latest' ? 86400000 : 3600000;
  if (tab !== input.tab || (input.status !== undefined && input.status !== 'ready') || !Number.isSafeInteger(observed) ||
      observed > now || now - observed > ttl) return { tab };
  if (tab === 'Calendar') {
    // Android can delay refreshes. Recheck the occurrence independently of the source age.
    const expires = timestamp(input.expires);
    const date = new Date(expires);
    if (!Number.isSafeInteger(expires) || expires <= now || !Number.isFinite(date.getTime())) return { tab };
    const allDay = date.getHours() === 23 && date.getMinutes() === 59 &&
      date.getSeconds() === 59 && date.getMilliseconds() === 999;
    if (input.day !== date.toISOString().slice(0, 10) && !(allDay && input.day === localDateKey(date))) return { tab };
  }
  // OS surfaces carry only an event ID. Resolve its market through the public detail read.
  const route = alertRoute({ ...input, mint: undefined, kind: tab.toLowerCase() });
  return typeof route === 'string' ? { tab } : { ...route.params, tab };
}
