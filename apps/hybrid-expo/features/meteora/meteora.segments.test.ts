/**
 * Unit tests for the Pools toolbar's segments (labels + the sort each one
 * runs) behind #1090, same style as meteora.pool-tiers.test.ts.
 *
 * Run: pnpm --filter hybrid-expo test:markets
 *
 * Pure — imports only meteora.segments.ts. No React Native, no fetching.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  METEORA_DEFAULT_SEGMENT,
  METEORA_FAVORITES_EMPTY_MESSAGE,
  METEORA_FAVORITES_EMPTY_TITLE,
  METEORA_SEGMENTS,
  meteoraSegment,
  meteoraSegmentSort,
} from './meteora.segments';

describe('meteora.segments', () => {
  it('carries the three segments with the mock labels, in mock order', () => {
    assert.deepEqual(
      METEORA_SEGMENTS.map((segment) => segment.label),
      ['Earning', 'Top fees', 'Favorites'],
    );
  });

  it('Earning sorts by fee/TVL, highest first', () => {
    const earning = meteoraSegment('earning');
    assert.equal(earning.sort, 'feeTvl');
    assert.equal(meteoraSegmentSort('earning'), 'feeTvl');
  });

  it('Top fees sorts by fees, highest first', () => {
    const topFees = meteoraSegment('topFees');
    assert.equal(topFees.sort, 'fees');
    assert.equal(meteoraSegmentSort('topFees'), 'fees');
  });

  it('Favorites has no sort of its own until #1093 brings the starred pools', () => {
    assert.equal(meteoraSegment('favorites').sort, null);
    assert.equal(meteoraSegmentSort('favorites'), null);
  });

  it('defaults to Earning and never fails an id lookup', () => {
    assert.equal(METEORA_DEFAULT_SEGMENT, 'earning');
    assert.equal(meteoraSegment('topFees').id, 'topFees');
    assert.equal(meteoraSegment(METEORA_DEFAULT_SEGMENT).id, 'earning');
  });

  it('the Favorites empty state is the one copy the issue fixes', () => {
    assert.equal(METEORA_FAVORITES_EMPTY_TITLE, 'No favourites yet');
    assert.equal(METEORA_FAVORITES_EMPTY_MESSAGE, 'Your starred pools will show up here.');
  });
});
