/**
 * Pure test for the Move panel's prefill input (issue #1049).
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/move-prefill.test.ts
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { heldMoveSource, applyMovePrefill, movePrefillVerb, resolveWalletTokenPrefill, type MovePrefill, type WalletTokenPrefill } from './move-prefill';
import type { WalletHoldings } from '@myboon/shared/wallet-summary';
import type { SwapToken } from '@/features/swap/swap.types';

/** The prefill arrives from callers, so out-of-scope names can reach the
 * function despite the narrow type. The cast keeps the strings testable. */
function outside(target: string): MovePrefill {
  return { to: target } as MovePrefill;
}

test('applyMovePrefill: each app names its own prefilled side', () => {
  assert.deepEqual(applyMovePrefill({ to: 'phoenix' }), {
    from: null,
    to: { place: { kind: 'app', app: 'phoenix' }, prefilled: true },
  });
  assert.deepEqual(applyMovePrefill({ from: 'polymarket' }), {
    from: { place: { kind: 'app', app: 'polymarket' }, prefilled: true },
    to: null,
  });
  assert.deepEqual(applyMovePrefill({ from: 'pacifica', to: 'polymarket' }), {
    from: { place: { kind: 'app', app: 'pacifica' }, prefilled: true },
    to: { place: { kind: 'app', app: 'polymarket' }, prefilled: true },
  });
});

test('No prefill, and out-of-scope or unknown names, keep both side defaults', () => {
  assert.deepEqual(applyMovePrefill(undefined), { from: null, to: null });
  assert.deepEqual(applyMovePrefill({}), { from: null, to: null });
  assert.deepEqual(applyMovePrefill(outside('meteora')), { from: null, to: null });
  assert.deepEqual(applyMovePrefill(outside('polygon')), { from: null, to: null });
  assert.deepEqual(applyMovePrefill(outside('solana')), { from: null, to: null });
  assert.deepEqual(applyMovePrefill(outside('jupiter')), { from: null, to: null });
});

test('movePrefillVerb: deposit when To is prefilled, withdraw when From is, else move', () => {
  assert.equal(movePrefillVerb(applyMovePrefill({ to: 'polymarket' })), 'deposit');
  assert.equal(movePrefillVerb(applyMovePrefill({ from: 'phoenix' })), 'withdraw');
  assert.equal(movePrefillVerb(applyMovePrefill(undefined)), 'move');
  // Both prefilled is To's turn: the mock's own verb order.
  assert.equal(movePrefillVerb(applyMovePrefill({ from: 'phoenix', to: 'pacifica' })), 'withdraw');
  // The flags drive the verb, not the launch prop: a user pick on a side
  // drops that side (prefilled: false), the other side keeps its flag.
  assert.equal(movePrefillVerb({ from: { prefilled: true }, to: { prefilled: false } }), 'withdraw');
  assert.equal(movePrefillVerb({ from: null, to: { prefilled: true } }), 'deposit');
  assert.equal(movePrefillVerb({ from: null, to: null }), 'move');
});

test('The prefilled side type carries the app place the panel picks', () => {
  // The panel turns each MovePrefillSide into its Side Pick with the same
  // flag, so the prefill row stays selected until the user picks another row
  // on that side.
  const state = applyMovePrefill({ to: 'phoenix' });
  assert.ok(state.to);
  assert.deepEqual(state.to.place, { kind: 'app', app: 'phoenix' });
  assert.equal(state.to.prefilled, true);
});

test('Move uses only the exact held mint, never an empty featured row or symbol collision', () => {
  const rows = [
    {address:'featured', symbol:'SOL'},
    {address:'empty', symbol:'SOL', balanceAtomic:'0'},
    {address:'held', symbol:'SOL', balanceAtomic:'1'},
  ];
  assert.equal(heldMoveSource(rows, 'held'),rows[2]);
  for (const mint of ['empty','featured','missing']) assert.equal(heldMoveSource(rows,mint),undefined);
});

test('wallet-token Move prefill preserves typed identity and rejects absent or ambiguous sources', () => {
  const prefill: WalletTokenPrefill = {
    source: 'solana', assetKey: 'spl:wrapped', kind: 'spl', mint: 'So111', quantityRaw: '2500', decimals: 9,
  };
  const holding = {
    assetKey: 'spl:wrapped', kind: 'spl', mint: 'So111', quantityRaw: '2500', decimals: 9,
    symbol: 'SOL', valueUsd: '0.25', priceUsd: '100', move24hPct: null, quoteAt: null,
    freshness: 'fresh', source: 'helius',
  } as const;
  const holdings = { asOf: 'now', gaps: [], partial: false, items: [holding] } as WalletHoldings;
  const row: SwapToken = { address: 'So111', symbol: 'SOL', name: 'Wrapped SOL', decimals: 9, balanceAtomic: '2500' };
  assert.equal(resolveWalletTokenPrefill(prefill, holdings, [row]), row);
  assert.equal(resolveWalletTokenPrefill(prefill, holdings, []), null);
  assert.equal(resolveWalletTokenPrefill(prefill, { ...holdings, items: [] }, [row]), null);
  assert.equal(resolveWalletTokenPrefill({ ...prefill, assetKey: 'native:sol' }, holdings, [row]), null);
  assert.equal(resolveWalletTokenPrefill(prefill, holdings, [row, { ...row }]), null);
  const native = { ...holding, assetKey: 'native:sol', kind: 'native' as const };
  assert.equal(resolveWalletTokenPrefill(prefill, { ...holdings, items: [holding, native] }, [row]), null);
  const wrappedSol = { ...prefill, assetKey: 'spl:wrapped', kind: 'spl' as const, mint: 'So11111111111111111111111111111111111111112' };
  const wrappedHolding = { ...holding, mint: wrappedSol.mint };
  assert.equal(resolveWalletTokenPrefill(wrappedSol, { ...holdings, items: [wrappedHolding] }, [{ ...row, address: wrappedSol.mint }]), null);
});
