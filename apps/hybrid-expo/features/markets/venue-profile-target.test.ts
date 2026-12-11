/**
 * Unit tests for the venue -> `openApp` id mapping (issue #1178).
 *
 * Run: cd apps/hybrid-expo && npx tsx --test features/markets/venue-profile-target.test.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { venueOpenAppId } from './venue-profile-target';

describe('venueOpenAppId', () => {
  it('maps phoenix to its openApp id', () => {
    assert.equal(venueOpenAppId('phoenix'), 'phoenix');
  });

  it('maps pacifica to its openApp id', () => {
    assert.equal(venueOpenAppId('pacifica'), 'pacifica');
  });

  it('maps meteora to its openApp id', () => {
    assert.equal(venueOpenAppId('meteora'), 'meteora');
  });

  it('maps polymarket to its openApp id', () => {
    assert.equal(venueOpenAppId('polymarket'), 'polymarket');
  });

  it('maps orca to null (no Wallet app view)', () => {
    assert.equal(venueOpenAppId('orca'), null);
  });

  it('maps an unknown venue id to null', () => {
    assert.equal(venueOpenAppId('some-future-venue'), null);
  });
});
