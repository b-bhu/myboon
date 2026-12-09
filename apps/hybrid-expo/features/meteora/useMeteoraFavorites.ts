/**
 * The favourite-pools hook (#1093): the app's window into one module-level
 * store of starred Meteora pool addresses, persisted on the phone. The
 * store is device-local and never per wallet (decided 8 Dec 2026), so the
 * same stars show on the Pools screen, its Favorites segment and the pool
 * detail header — every `useMeteoraFavorites()` call reads the one store,
 * and a toggle anywhere updates every mounted subscriber.
 *
 * Storage is the app's existing AsyncStorage helper, like the swap pair
 * memory and the Meteora pending store: one key (meteora.favorites.v1)
 * holding a JSON array of pool addresses written through the pure logic in
 * meteora.favorites.ts. A failed read is "no favourites yet", a failed
 * write is dropped, and a corrupt or wrong-shape payload parses to an
 * empty list — storage trouble never breaks the screens. Lists survive an
 * app restart because each write goes straight to the phone's storage.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import {
  isFavorite as isFavoriteIn,
  METEORA_FAVORITES_KEY,
  parseFavorites,
  removeFavorite as removeFavoriteIn,
  toggleFavorite as toggleFavoriteIn,
} from '@/features/meteora/meteora.favorites';

/** The one snapshot every hook call reads. */
export interface MeteoraFavoritesSnapshot {
  /** The starred pool addresses, in star order (oldest first). */
  list: readonly string[];
  /** False until the phone's stored list has been read once. */
  hydrated: boolean;
}

let snapshot: MeteoraFavoritesSnapshot = { list: [], hydrated: false };
const listeners = new Set<() => void>();

function setSnapshot(next: MeteoraFavoritesSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

/** useSyncExternalStore wiring; the store is module-level, never per mount. */
export function subscribeMeteoraFavorites(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function meteoraFavoritesSnapshot(): MeteoraFavoritesSnapshot {
  return snapshot;
}

/** Reads the phone's stored list exactly once; the store latches the load. */
export async function ensureMeteoraFavoritesLoaded(): Promise<void> {
  if (snapshot.hydrated) return;
  let list: string[] = [];
  try {
    list = parseFavorites(await AsyncStorage.getItem(METEORA_FAVORITES_KEY));
  } catch {
    // A failed read is "no favourites yet" — the screens stay usable.
  }
  if (!snapshot.hydrated) setSnapshot({ list, hydrated: true });
}

function writeThrough(list: readonly string[]): void {
  void AsyncStorage.setItem(METEORA_FAVORITES_KEY, JSON.stringify(list)).catch(() => {
    // A failed write is dropped — the next toggle rewrites the whole list.
  });
}

/**
 * Flips a pool's star and writes through. React state first (the stars move
 * at once), the phone's storage after — never the reverse.
 */
export function toggleMeteoraFavorite(address: string): void {
  if (typeof address !== 'string' || address.length === 0) return;
  const list = toggleFavoriteIn(snapshot.list, address);
  setSnapshot({ ...snapshot, list });
  writeThrough(list);
}

/**
 * Drops one address from the store without adding it back. Favorites
 * loading uses this to prune a star whose pool no longer exists or can no
 * longer be opened — the contract says drop it silently.
 */
export function removeMeteoraFavorite(address: string): void {
  if (!isFavoriteIn(snapshot.list, address)) return;
  const list = removeFavoriteIn(snapshot.list, address);
  setSnapshot({ ...snapshot, list });
  writeThrough(list);
}

/** Test seam: clear the store so a test starts from no favourites. */
export function resetMeteoraFavoritesForTests(): void {
  snapshot = { list: [], hydrated: false };
}

export interface MeteoraFavorites {
  favorites: readonly string[];
  hydrated: boolean;
  isFavorite(poolAddress: string): boolean;
  toggleFavorite(poolAddress: string): void;
  removeFavorite(poolAddress: string): void;
}

export function useMeteoraFavorites(): MeteoraFavorites {
  const current = useSyncExternalStore(subscribeMeteoraFavorites, meteoraFavoritesSnapshot);

  // App start (the hook's first mount): read the phone's stored list once.
  useEffect(() => {
    void ensureMeteoraFavoritesLoaded();
  }, []);

  const isFavorite = useCallback(
    (poolAddress: string) => isFavoriteIn(current.list, poolAddress),
    [current.list],
  );

  return {
    favorites: current.list,
    hydrated: current.hydrated,
    isFavorite,
    toggleFavorite: toggleMeteoraFavorite,
    removeFavorite: removeMeteoraFavorite,
  };
}
