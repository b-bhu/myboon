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
