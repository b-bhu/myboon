/**
 * Meteora pool detail state machine (#1126).
 *
 * Locks the behavior contract: which state the pool detail shows for every
 * combination of on-screen data and latest-read failure (first-load
 * skeletons, could-not-load without and with earlier data, not-available,
 * loaded), which reads count as "not available" (no Retry), and the strip's
 * age text — seconds while the data is under a minute old, minutes after.
 *
 * Run: pnpm --filter hybrid-expo test:markets
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { MeteoraClientError } from '@myboon/shared/meteora';

import {
  getMeteoraPoolDataAgeText,
  getMeteoraPoolDetailState,
  getMeteoraPoolFailureKind,
} from './meteora.pool-state';

describe('meteora pool detail state (#1126)', () => {
  it('a first load with no data yet and no failure shows skeletons', () => {
    assert.equal(getMeteoraPoolDetailState({ hasPoolData: false, failureKind: null }), 'loading-first-time');
  });

  it('a failed first load with no data shows the could-not-load message', () => {
    assert.equal(
      getMeteoraPoolDetailState({ hasPoolData: false, failureKind: 'load-failed' }),
      'could-not-load-no-data',
    );
  });

  it('a failed refresh over an earlier read keeps the data dimmed under the strip', () => {
    assert.equal(
      getMeteoraPoolDetailState({ hasPoolData: true, failureKind: 'load-failed' }),
      'could-not-load-with-data',
    );
  });

  it('a not-approved or not-found pool is not available, with or without data', () => {
    assert.equal(
      getMeteoraPoolDetailState({ hasPoolData: false, failureKind: 'not-available' }),
      'not-available',
    );
    assert.equal(
      getMeteoraPoolDetailState({ hasPoolData: true, failureKind: 'not-available' }),
      'not-available',
    );
  });

  it('a successful read (loaded, or kept on screen across a refocus re-read) shows the pool', () => {
    assert.equal(getMeteoraPoolDetailState({ hasPoolData: true, failureKind: null }), 'loaded');
  });

  it('a not-approved pool read needs no Retry', () => {
    assert.equal(getMeteoraPoolFailureKind(new MeteoraClientError('POOL_NOT_APPROVED', 'not approved')), 'not-available');
  });

  it('an invalid pool address needs no Retry', () => {
    assert.equal(getMeteoraPoolFailureKind(new MeteoraClientError('INVALID_ADDRESS', 'poolAddress is not a valid Solana address')), 'not-available');
  });

  it('a missing pool (upstream 404) needs no Retry', () => {
    assert.equal(
      getMeteoraPoolFailureKind(new MeteoraClientError('UPSTREAM_RESPONSE_INVALID', 'request failed with 404', 404)),
      'not-available',
    );
  });

  it('network, upstream and unknown failures stay retryable load failures', () => {
    assert.equal(getMeteoraPoolFailureKind(new MeteoraClientError('UPSTREAM_UNAVAILABLE', 'unavailable')), 'load-failed');
    assert.equal(getMeteoraPoolFailureKind(new MeteoraClientError('UPSTREAM_RATE_LIMITED', 'rate limited', 429)), 'load-failed');
    assert.equal(getMeteoraPoolFailureKind(new Error('Network request failed')), 'load-failed');
    assert.equal(getMeteoraPoolFailureKind(null), 'load-failed');
  });
});

describe('the could-not-load strip age text (#1126)', () => {
  it('counts in seconds while the data is under a minute old', () => {
    const now = 1_700_000_000_000;
    assert.equal(getMeteoraPoolDataAgeText(now, now), '0s ago');
    assert.equal(getMeteoraPoolDataAgeText(now, now - 45_000), '45s ago');
    assert.equal(getMeteoraPoolDataAgeText(now, now - 59_000), '59s ago');
  });

  it('counts in whole minutes after a minute', () => {
    const now = 1_700_000_000_000;
    assert.equal(getMeteoraPoolDataAgeText(now, now - 60_000), '1 min ago');
    assert.equal(getMeteoraPoolDataAgeText(now, now - 125_000), '2 min ago');
    assert.equal(getMeteoraPoolDataAgeText(now, now - 15 * 60_000), '15 min ago');
  });

  it('never counts backwards', () => {
    const now = 1_700_000_000_000;
    assert.equal(getMeteoraPoolDataAgeText(now, now + 5_000), '0s ago');
  });
});
