import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused } from '@react-navigation/native';
import { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { favorites, session, type State } from './session';

const stars = favorites(AsyncStorage);
export async function requestCatalog(signal: AbortSignal): Promise<unknown> {
  const endpoint =
    (__DEV__ && process.env.EXPO_PUBLIC_PHOENIX_DISCOVERY_URL) ||
    resolveApiBaseUrl() + '/perps/phoenix/discovery';
  const response = await fetchWithTimeout(endpoint, {
    signal,
    timeoutMs: 12000,
  });
  if (!response.ok) throw Error('Phoenix discovery unavailable');
  return response.json();
}
export function useDiscovery() {
  const focused = useIsFocused();
  const [state, setState] = useState<State>({ data: null, failed: false, pulling: false, now: Date.now() });
  const client = useMemo(() => session(requestCatalog, setState), []);
  useLayoutEffect(() => {
    if (!focused) return;
    const sync = () => client.setActive(AppState.currentState === 'active');
    const subscription = AppState.addEventListener('change', sync);
    sync();
    return () => {
      subscription.remove();
      client.setActive(false);
    };
  }, [focused, client]);
  const [saved, setSaved] = useState<Set<string> | null>(null);
  const ids = useRef<Set<string> | null>(null);
  useEffect(() => {
    let mounted = true;
    void stars.load().then((s) => {
      if (mounted) {
        ids.current = s;
        setSaved(s);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);
  function toggle(id: string) {
    if (!ids.current) return;
    const next = new Set(ids.current);
    if (!next.delete(id)) next.add(id);
    ids.current = next;
    setSaved(next);
    void stars.save(next);
  }
  return { ...state, saved, toggle, refresh: client.refresh };
}
