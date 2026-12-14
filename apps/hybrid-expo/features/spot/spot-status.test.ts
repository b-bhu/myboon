import assert from 'node:assert/strict';
import test from 'node:test';
import { spotStatus } from './spot-status';

test('Spot labels missing verification independently from risk signals', () => {
  for (const [verification, label] of [
    ['unknown', 'Verification unavailable'],
    ['unverified', 'Unverified token'],
    ['verified', 'Verified token'],
  ] as const) {
    const warnings = { verification, organicActivity: 'unknown' as const };
    assert.deepEqual(spotStatus({ ...warnings, suspicious: null }), { verification: label, risk: null });
    assert.deepEqual(spotStatus({ ...warnings, suspicious: true }), { verification: label, risk: 'Suspicious signal' });
  }
});
