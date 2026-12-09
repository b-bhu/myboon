/**
 * Unit tests for the pure favourites logic (#1093), same style as
 * meteora.segments.test.ts.
 *
 * Run: pnpm --filter hybrid-expo test:markets
 *
 * Pure — imports only meteora.favorites.ts. No React Native, no storage.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  METEORA_FAVORITES_KEY,
  METEORA_FAVORITES_LIMIT,
  addFavorite,
  isFavorite,
  parseFavorites,
  removeFavorite,
  toggleFavorite,
} from './meteora.favorites';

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
});
