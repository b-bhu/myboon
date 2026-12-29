import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { patches, preferenceKey, project, visibleDrawings, type Capabilities, type Identity, type Preferences, type Scope } from './market-chart.preference-codec';
import { sessionFor, Slot, type PreferenceStorage } from './market-chart.preference-store';

export { preferenceKey, type Capabilities, type Identity, type Preferences, type Scope } from './market-chart.preference-codec';
export type { PreferenceStorage, PreferenceStatus } from './market-chart.preference-store';

export interface ChartPreferenceOptions extends Identity {
  enabled?: boolean;
  storage?: PreferenceStorage;
  defaults?: Preferences;
  capabilities: Capabilities;
  overrides?: Preferences;
  /** Supply applicable platform settings here. They take precedence over host choices. */
  accessibility?: Pick<Preferences, 'mode' | 'auto'>;
}

function useScope(scope: Scope, options: ChartPreferenceOptions) {
  const { user, storage } = options;
  const key = preferenceKey(scope, options);
  const owner = options.enabled && key ? storage : undefined;
  const localVenue = scope === 'user' ? undefined : options.venue;
  const localInstrument = scope === 'instrument' ? options.instrument : undefined;
  const binding = useMemo(() => {
    // No registration or I/O until React subscribes. A new binding starts with a blank snapshot.
    let slot = new Slot(undefined, scope, key ?? '');
    if (owner) slot.snapshot.status = 'hydrating';
    let active = false;
    return {
      subscribe(listener: () => void) {
        if (owner && user) slot = sessionFor(owner, user).slot(scope, key!);
        active = true;
        const detach = slot.subscribe(listener);
        return () => { active = false; detach(); };
      },
      snapshot: () => slot.snapshot,
      current: (generation: number) => active && generation === slot.snapshot.generation && !slot.session?.closed ? slot : undefined,
    };
  }, [scope, owner, user, key, localVenue, localInstrument]);
  const snapshot = useSyncExternalStore(binding.subscribe, binding.snapshot);
  return useMemo(() => ({ ...snapshot, current: () => binding.current(snapshot.generation) }), [binding, snapshot]);
}

export async function signOutChartUser(storage: PreferenceStorage, user: string) {
  if (preferenceKey('user', { user })) await sessionFor(storage, user).signOut();
}

const scopes = ['user', 'venue', 'instrument'] as const;

/** Parent-side only. Keep the same adapter object for all charts in a session.
 * Use opaque IDs. Omit instrument for sensitive drawings. Storage is unencrypted. */
export function useMarketChartPreferences(options: ChartPreferenceOptions) {
  const { capabilities, defaults, overrides, accessibility, layout } = options;
  const user = useScope('user', options);
  const venue = useScope('venue', options);
  const instrument = useScope('instrument', options);
  const bindings = { user, venue, instrument };
  const records = overrides?.drawings ?? instrument.fields.drawings ?? defaults?.drawings;
  const drawings = useMemo(() => visibleDrawings(capabilities.drawings, records), [capabilities.drawings, records]);
  const values = useMemo(() => project(capabilities, layout, defaults ?? {}, { ...overrides, ...accessibility },
    user.fields, venue.fields), [capabilities, layout, defaults, overrides, accessibility, user.fields, venue.fields]);

  // Invalidate callbacks even on A -> B -> A when a parent venue survives both changes.
  const lifetime = useMemo(() => ({ active: false }), [options.user, options.venue, options.instrument,
    layout, options.enabled, options.storage, user.generation, venue.generation, instrument.generation]);
  useLayoutEffect(() => {
    lifetime.active = true;
    return () => { lifetime.active = false; };
  }, [lifetime]);
  useLayoutEffect(() => {
    if (!options.enabled || !options.storage || !preferenceKey('user', options)) return;
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') for (const scope of scopes) bindings[scope].current()?.flush();
    });
    return () => subscription.remove();
  }, [lifetime]);

  function commit(next: Preferences) {
    if (!lifetime.active) return;
    const changes = patches(capabilities, layout, values, next);
    for (const scope of scopes) {
      const change = changes[scope];
      if (change) bindings[scope].current()?.commit(change);
    }
  }
  // A confirmed interval belongs only to the venue. Its binding checks the
  // original owner, account, venue, subscription and venue reset generation.
  function commitInterval(interval: string) {
    const change = patches(capabilities, undefined, values, { interval }).venue;
    if (change) venue.current()?.commit(change);
  }
  return {
    values: { ...values, drawings }, commit, commitInterval,
    status: { user: user.status, venue: venue.status, instrument: instrument.status },
    failures: { user: user.failure, venue: venue.failure, instrument: instrument.failure },
    dirty: { user: user.dirty, venue: venue.dirty, instrument: instrument.dirty },
    dirtyFields: { user: user.dirtyFields, venue: venue.dirtyFields, instrument: instrument.dirtyFields },
    retry: (scope: Scope) => lifetime.active ? bindings[scope].current()?.retry() : undefined,
    reset: (scope: Scope) => lifetime.active ? bindings[scope].current()?.reset() : undefined,
    signOut: async () => {
      if (lifetime.active) await user.current()?.session?.signOut();
    },
  };
}
