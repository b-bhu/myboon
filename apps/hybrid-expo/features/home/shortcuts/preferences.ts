import { visibleApp } from '@/lib/app-availability';
import { catalog, type CatalogEntry } from '../apps-catalog';
import type { ShortcutOption, ShortcutSection } from './types';

export type AppId = CatalogEntry['id'];
const allLaunchers: AppId[] = ['spot','swap','phoenix','meteora','orca','raydium','kamino','polymarket'];
const allMarkets: AppId[] = ['phoenix','meteora','polymarket','swap','spot','orca','raydium','kamino'];
export const launcherOrder = allLaunchers.filter(visibleApp);
export const marketOrder = allMarkets.filter(visibleApp);
export const comparisonAvailable = ['meteora', 'orca', 'raydium'].every(visibleApp);
export const byId = Object.fromEntries(catalog.map(entry => [entry.id, entry])) as Record<AppId, CatalogEntry>;
export type Preferences = { list: boolean; comparePools?: boolean; pins: Partial<Record<AppId, ShortcutOption[]>> };
export const initial: Preferences = { list: false, pins: {} };

export function readPreferences(value: string | null): Preferences {
  if (!value) return initial;
  try {
    const saved = JSON.parse(value);
    const pins: Preferences['pins'] = {};
    for (const app of allMarkets) {
      const rows = saved?.pins?.[app];
      if (!Array.isArray(rows)) continue;
      const valid = rows.filter(item => typeof item?.id === 'string' && item.id.startsWith(app + ':')
        && item.id.length < 300 && typeof item.label === 'string' && item.label.length <= 512);
      if (!rows.length || valid.length) pins[app] = valid;
    }
    const compare = typeof saved?.comparePools === 'boolean' ? { comparePools: saved.comparePools } : {};
    return { list: saved?.list === true, pins, ...compare };
  } catch { return initial; }
}

// A saved venue or an explicit opt-out predates the comparison. Never replace
// a user's pool tier or silently add back a hidden venue.
export function comparePools(prefs: Preferences) {
  if (!comparisonAvailable) return false;
  return prefs.comparePools ?? (prefs.pins.meteora === undefined &&
    prefs.pins.orca === undefined && prefs.pins.raydium === undefined);
}

type Source = Pick<ShortcutSection, 'options' | 'defaults'>;
export function selection(prefs: Preferences, app: AppId, section: Source) {
  const saved = prefs.pins[app];
  const ids = saved?.map(item => item.id) ?? section.defaults;
  const options = [...section.options];
  for (const item of saved ?? []) {
    if (!options.some(option => option.id === item.id)) options.push(item);
  }
  const visible = ids.filter(id => section.options.some(option => option.id === id));
  return { options, ids, visible, unavailable: ids.length - visible.length };
}

export function changePin(prefs: Preferences, app: AppId, section: Source, id: string): Preferences {
  const { options, ids } = selection(prefs, app, section);
  const next = options.filter(item => ids.includes(item.id) !== (item.id === id));
  return { ...prefs, comparePools: comparisonAvailable ? comparePools(prefs) : prefs.comparePools, pins: { ...prefs.pins, [app]: next } };
}
