/**
 * move-no-route tests (issue #819) — the "Route not supported" slider: the
 * two lines for a Solana, Base and unknown source, and the one-tap fix chain
 * from `moveNoRouteFix` — no flip on a Solana ↔ Base token-pair miss, the
 * other launch chain on a same-chain miss, the first launch chain when the
 * rejected source is outside the launch scope.
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/move-no-route.test.ts
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { moveNoRouteCopy, moveNoRouteFix } from './move-no-route';

// Launch ids (shared wallet-move; the dials list Solana and Base only, #813).
const SOLANA = 792703809;
const BASE = 8453;
// The route's fixed plain reason (packages/api/src/wallet-move/routes.ts).
const REASON = 'Move launches on Solana and Base for now. Pick one of those chains to start the move.';

// The small line names the From chain. From already ≠ To, so there is no
// strong line: changing the chain is not the fix, the token is.
test('copy, Solana source: "No route · Solana not supported yet", no strong line', () => {
  const copy = moveNoRouteCopy(SOLANA, BASE, REASON);
  assert.equal(copy.small, 'No route · Solana not supported yet');
  assert.equal(copy.strong, '');
  // It plugs into the off Move slider: never swipeable, never a request retry.
  assert.equal(copy.off, true);
  assert.equal(copy.retryOnTap, false);
  assert.equal(copy.feeSplit, null);
});

test('copy, Base source: "No route · Base not supported yet", no strong line', () => {
  const copy = moveNoRouteCopy(BASE, SOLANA, REASON);
  assert.equal(copy.small, 'No route · Base not supported yet');
  assert.equal(copy.strong, '');
  assert.equal(copy.off, true);
});

// The fixed route reason names both launch chains and never the rejected
// chain, so a source outside the launch scope has no name to read: the
// contract's fallback — "This chain". Its fix is the first launch chain that
// is not the destination (Solana, then Base).
test('copy, unknown source with To = Base: "This chain" and "Tap to use Solana"', () => {
  const copy = moveNoRouteCopy(1, BASE, REASON);
  assert.equal(copy.small, 'No route · This chain not supported yet');
  assert.equal(copy.strong, 'Tap to use Solana');
  assert.equal(copy.off, true);
});

// A same-chain miss: the other launch chain is the one-tap fix.
test('copy, same-chain Solana: "Tap to use Base"', () => {
  const copy = moveNoRouteCopy(SOLANA, SOLANA, REASON);
  assert.equal(copy.small, 'No route · Solana not supported yet');
  assert.equal(copy.strong, 'Tap to use Base');
});

test('moveNoRouteFix: a launch pair miss is null; same-chain and unknown sources offer the launch chain', () => {
  // Solana ↔ Base: the person changes the token, not the chain.
  assert.equal(moveNoRouteFix(SOLANA, BASE), null);
  assert.equal(moveNoRouteFix(BASE, SOLANA), null);
  // Same-chain: the other launch chain.
  assert.equal(moveNoRouteFix(SOLANA, SOLANA), 'base');
  assert.equal(moveNoRouteFix(BASE, BASE), 'solana');
  // The rejected source is not a launch chain: first launch chain ≠ destination.
  assert.equal(moveNoRouteFix(1, BASE), 'solana');
  assert.equal(moveNoRouteFix(1, SOLANA), 'base');
});
