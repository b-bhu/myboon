/**
 * polymarketConnect — the #1073 entry rule, tested pure.
 *
 * Run: pnpm --filter hybrid-expo test:wallet
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { planPolymarketEntry, POLYMARKET_PROVISION_ERROR } from './polymarketConnect';

test('a signed-in user tapping a Polymarket setup control gets the silent provision path', () => {
  assert.deepEqual(planPolymarketEntry({ hasSigner: false, isPrivyUser: true }), { kind: 'connect_signer' });
});

test('no Privy session keeps the email/Google sheet as the entry', () => {
  assert.deepEqual(planPolymarketEntry({ hasSigner: false, isPrivyUser: false }), { kind: 'open_sheet' });
});

test('an existing signer never reroutes — the normal enable path continues', () => {
  assert.deepEqual(planPolymarketEntry({ hasSigner: true, isPrivyUser: true }), { kind: 'signer_ready' });
  assert.deepEqual(planPolymarketEntry({ hasSigner: true, isPrivyUser: false }), { kind: 'signer_ready' });
});

test('the failed-provision Alert copy is the one the issue fixes', () => {
  assert.equal(POLYMARKET_PROVISION_ERROR.title, "Couldn't create your Polymarket wallet");
  assert.equal(POLYMARKET_PROVISION_ERROR.body, 'Try again in a moment.');
});
