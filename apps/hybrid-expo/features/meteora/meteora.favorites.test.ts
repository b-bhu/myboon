/**
 * Unit tests for the pure favourites logic (#1093), same style as
 * meteora.segments.test.ts — plus the store's change seam behind the live
 * Favorites segment (#1093 send-back): the store module reads the plain
 * react and AsyncStorage packages, which load fine under node; nothing
 * touches storage here (the write-through is swallowed).
 *
 * Run: pnpm --filter hybrid-expo test:markets
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  METEORA_FAVORITES_KEY,
  METEORA_FAVORITES_LIMIT,
  addFavorite,
  isFavorite,
  keepFavoritePools,
  readFavoritePools,
  parseFavorites,
  removeFavorite,
  toggleFavorite,
} from './meteora.favorites';
import {
  meteoraFavoritesSnapshot,
  removeMeteoraFavorite,
  resetMeteoraFavoritesForTests,
  subscribeMeteoraFavorites,
  toggleMeteoraFavorite,
} from './useMeteoraFavorites';

describe('meteora.favorites', () => {
  it('storing happens under the one versioned key, loading is capped at 20 (decided 8 Dec 2026)', () => {
    assert.equal(METEORA_FAVORITES_KEY, 'meteora.favorites.v1');
    assert.equal(METEORA_FAVORITES_LIMIT, 20);
  });

  it('toggling an unstarred pool stars it at the end, preserving star order', () => {
    assert.deepEqual(toggleFavorite(['pool-a'], 'pool-b'), ['pool-a', 'pool-b']);
    assert.deepEqual(toggleFavorite([], 'pool-a'), ['pool-a']);
  });

  it('toggling a starred pool unstars it, keeping the rest in order', () => {
    assert.deepEqual(toggleFavorite(['pool-a', 'pool-b', 'pool-c'], 'pool-b'), ['pool-a', 'pool-c']);
    assert.deepEqual(toggleFavorite(['pool-a'], 'pool-a'), []);
  });

  it('toggle never mutates its input and returns a new list each time', () => {
    const list = ['pool-a', 'pool-b'];
    const starred = toggleFavorite(list, 'pool-c');
    assert.deepEqual(list, ['pool-a', 'pool-b']);
    assert.notEqual(starred, list);
    const unstarred = toggleFavorite(starred, 'pool-c');
    assert.deepEqual(unstarred, ['pool-a', 'pool-b']);
    assert.notEqual(unstarred, starred);
    assert.notEqual(unstarred, list);
  });

  it('adding a star never duplicates an address — the dedupe rule', () => {
    assert.deepEqual(addFavorite(['pool-a'], 'pool-a'), ['pool-a']);
    assert.deepEqual(addFavorite(['pool-a', 'pool-b'], 'pool-a'), ['pool-a', 'pool-b']);
    assert.deepEqual(removeFavorite(['pool-a', 'pool-a', 'pool-b'], 'pool-a'), ['pool-b']);
  });

  it('membership answers for the star look and the Favorites segment', () => {
    const list = ['pool-a', 'pool-b'];
    assert.equal(isFavorite(list, 'pool-a'), true);
    assert.equal(isFavorite(list, 'pool-c'), false);
    assert.equal(isFavorite([], 'pool-a'), false);
  });

  it('a stored payload parses defensively: junk, wrong shape and dupes never reach the list', () => {
    assert.deepEqual(parseFavorites(null), []);
    assert.deepEqual(parseFavorites(undefined), []);
    assert.deepEqual(parseFavorites(''), []);
    assert.deepEqual(parseFavorites('not json'), []);
    assert.deepEqual(parseFavorites('{"a":1}'), []);
    assert.deepEqual(parseFavorites('"pool-a"'), []);
    assert.deepEqual(parseFavorites('[42, null, "pool-a", "", "pool-a", "pool-b"]'), ['pool-a', 'pool-b']);
    assert.deepEqual(parseFavorites(JSON.stringify(['pool-a', 'pool-b'])), ['pool-a', 'pool-b']);
  });

  describe('the live Favorites segment (send-back round 1: a store change while the segment stays mounted)', () => {
    /** getPool results the segment has already loaded, in load order. */
    const loaded = [{ address: 'pool-b' }, { address: 'pool-a' }];

    it('a star flipped from another mounted screen (the pool detail header) drops its row from the rendered favourites at once — the store notifies, nothing re-fetches', () => {
      resetMeteoraFavoritesForTests();
      toggleMeteoraFavorite('pool-b'); // starred earlier (from the row)
      toggleMeteoraFavorite('pool-a');
      assert.deepEqual(meteoraFavoritesSnapshot().list, ['pool-b', 'pool-a']);

      // The segment observes the store exactly as useMeteoraFavorites does.
      const notified: string[][] = [];
      const unsubscribe = subscribeMeteoraFavorites(() => {
        notified.push([...meteoraFavoritesSnapshot().list]);
      });

      // Unstar pool-b from the pool detail header (its toggle path).
      toggleMeteoraFavorite('pool-b');
      unsubscribe();

      // The notification lands during the toggle, with the store's new list.
      assert.deepEqual(notified, [['pool-a']]);
      // The loaded row leaves when the segment applies the store list —
      // keepFavoritePools, the same patch the row star uses; no loader ran,
      // no pull-to-refresh, no segment round-trip.
      assert.deepEqual(
        keepFavoritePools(loaded, meteoraFavoritesSnapshot().list),
        [{ address: 'pool-a' }],
      );
    });

    it('the row star\'s unstar (the same store toggle) drops only that row, keeping the rest in load order', () => {
      const rows = [{ address: 'pool-a' }, { address: 'pool-b' }, { address: 'pool-c' }];
      assert.deepEqual(
        keepFavoritePools(rows, ['pool-a', 'pool-c']),
        [{ address: 'pool-a' }, { address: 'pool-c' }],
      );
    });

    it('rows still starred all come back unchanged in content and order, so an unrelated store change never drops a live row', () => {
      assert.deepEqual(keepFavoritePools(loaded, ['pool-b', 'pool-a']), loaded);
      assert.deepEqual(keepFavoritePools([], ['pool-a']), []);
    });

    it('a star unstarred while the segment\'s load is in flight is not handed back when the load lands — the completion filters against the store, not the load snapshot', () => {
      resetMeteoraFavoritesForTests();
      toggleMeteoraFavorite('pool-a');
      toggleMeteoraFavorite('pool-b');
      // Both addresses were captured by the getPool calls; pool-b was
      // unstarred from the detail header while they were still out.
      removeMeteoraFavorite('pool-b');
      const loadSnapshotRows = [{ address: 'pool-a' }, { address: 'pool-b' }];
      assert.deepEqual(
        keepFavoritePools(loadSnapshotRows, meteoraFavoritesSnapshot().list),
        [{ address: 'pool-a' }],
      );
    });
  });
});

it('bounds simultaneous favorites requests, preserving order and individual failures', async () => {
  let active = 0;
  let peak = 0;
  const rows = Array.from({ length: 20 }, (_, i) => String(i));
  const results = await readFavoritePools(rows, async address => {
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    if (address === '2') throw new Error('failed');
    return address;
  }, () => true);
  assert.equal(peak, 4);
  assert.equal(results[2].status, 'rejected');
  assert.deepEqual(results[19], { status: 'fulfilled', value: '19' });
  let dispatched = 0;
  await readFavoritePools(rows, async () => ++dispatched, () => dispatched < 4);
  assert.equal(dispatched, 4);
});
