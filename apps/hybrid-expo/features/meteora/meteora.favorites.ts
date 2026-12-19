/**
 * Pure favourites logic for Meteora pools (#1093): the starred pools behind
 * the Favorites segment. Plain module — no React Native, no storage, no
 * fetching — unit-tested with tsx --test (meteora.favorites.test.ts).
 *
 * The list is a plain array of pool addresses in star order (the order a
 * pool was starred, oldest first). Storage lives on the phone through the
 * hook's wiring (useMeteoraFavorites) under one versioned key; this module
 * stays framework-free so its test is pure.
 *
 * A favourite is a pool address, not a wallet-scoped entry: the list is
 * device-local, never per wallet (decided 8 Dec 2026).
 */

/** The one storage key: a JSON array of pool-address strings. */
export const METEORA_FAVORITES_KEY = 'meteora.favorites.v1';

/**
 * The Favorites segment loads each favourite with one getPool call
 * (decided 8 Dec 2026); the load is capped at this many stars.
 */
export const METEORA_FAVORITES_LIMIT = 20;

/** Star a pool: the address appended at the end (star order) as a new list. */
export function addFavorite(list: readonly string[], address: string): string[] {
  if (list.includes(address)) return [...list];
  return [...list, address];
}

/** Unstar a pool: every copy of the address leaves, order otherwise kept. */
export function removeFavorite(list: readonly string[], address: string): string[] {
  return list.filter((item) => item !== address);
}

/**
 * Toggle a pool's star, returning a new list. Adding a star never
 * duplicates an address, and removing a star drops every copy — a list
 * can never carry a duplicated pool. Order is otherwise preserved.
 */
export function toggleFavorite(list: readonly string[], address: string): string[] {
  return list.includes(address) ? removeFavorite(list, address) : addFavorite(list, address);
}

/** Whether the pool is starred in this list. */
export function isFavorite(list: readonly string[], address: string): boolean {
  return list.includes(address);
}

/**
 * The Favorites segment's live patch (#1093, send-back): while the segment
 * stays mounted, a star can flip from another screen (the pool detail
 * header) — the store notifies every subscriber, and this patch drops the
 * loaded rows whose star has left, at once and with nothing re-fetched
 * (the row star's unstar path drops the same way). Rows still starred keep
 * their load order. Generic over the row shape so the module stays free of
 * the pool-summary type.
 */
export function keepFavoritePools<T extends { address: string }>(
  loaded: readonly T[],
  favorites: readonly string[],
): T[] {
  const starred = new Set(favorites);
  return loaded.filter((pool) => starred.has(pool.address));
}

/**
 * Defensive parse of the stored payload: any missing, corrupt or wrong-shape
 * value reads as an empty list, duplicates and non-string entries are
 * dropped, and parse trouble never throws.
 */
export function parseFavorites(raw: string | null | undefined): string[] {
  if (raw == null || raw.length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const addresses: string[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
        seen.add(item);
        addresses.push(item);
      }
    }
    return addresses;
  } catch {
    return [];
  }
}

/** Preserve star order and per-pool failures. Stop dispatching superseded loads. */
export async function readFavoritePools<T>(
  addresses: readonly string[],
  read: (address: string) => Promise<T>,
  isCurrent: () => boolean,
): Promise<PromiseSettledResult<T>[]> {
  const results: PromiseSettledResult<T>[] = [];
  let next = 0;
  const worker = async () => {
    while (next < addresses.length && isCurrent()) {
      const index = next++;
      try {
        results[index] = { status: 'fulfilled', value: await read(addresses[index]) };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, addresses.length) }, worker));
  return results;
}
