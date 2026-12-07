/**
 * Tests for Move's own Solana-wallet token rule (issue #1063): filtering and
 * sort only. The SOLANA WALLET groups list SOL, USDC, and held tokens worth
 * $0.01 or more, biggest USD value first; a token worth less, or nothing
 * (unpriced), is reachable only through "Other token…" search. The fixtures
 * are SwapTokens, the shape `heldTokensFromBalances` produces — the rule
 * runs on top of its output, and Swap's behaviour itself is not touched.
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/move/move-token-rows.test.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { moveTokenRows, walletSolBalanceUi } from './move-token-rows';
import { planMove } from './move-plan';
import type { MovePlace } from './move-plan';
import type { SwapToken } from '@/features/swap/swap.types';

/** The two featured mints, exactly as the rule pins them. */
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

const held = (token: Partial<SwapToken>): SwapToken => ({
  address: token.address ?? `mint-${token.symbol ?? '?'}`,
  symbol: token.symbol ?? '?',
  name: token.name ?? token.symbol ?? '?',
  decimals: token.decimals ?? 6,
  ...token,
});

/** Order as symbols+addresses, what the assertions read. */
const symbolsOf = (tokens: SwapToken[]): string[] => tokens.map((token) => token.symbol);

const FIVE_USD = held({ symbol: 'GOOD', usdValue: 5 });
const HALF_CENT = held({ symbol: 'DUST', usdValue: 0.005 });
const UNPRICED = held({ symbol: 'SPAM', usdValue: null });
const EDGE = held({ symbol: 'EDGE', usdValue: 0.01 });
const SOL_HOLD = held({ address: SOL_MINT, symbol: 'SOL', decimals: 9, usdValue: 0.02 });
const USDC_HOLD = held({ address: USDC_MINT, symbol: 'USDC', decimals: 6, usdValue: 12 });

describe('moveTokenRows (#1063: SOLANA WALLET lists SOL, USDC and tokens worth $0.01+)', () => {
  it('keeps only the priced tokens, with SOL and USDC, biggest value first', () => {
    // The acceptance case: held tokens worth $5, $0.005 and unpriced — only
    // the $5 token (plus SOL and USDC) is listed.
    const rows = moveTokenRows([FIVE_USD, HALF_CENT, UNPRICED]);
    assert.deepEqual(symbolsOf(rows), ['GOOD', 'SOL', 'USDC']);
  });

  it('lists a token worth exactly $0.01 ("0.01 or more")', () => {
    const rows = moveTokenRows([EDGE]);
    assert.deepEqual(symbolsOf(rows), ['EDGE', 'SOL', 'USDC']);
  });

  it('lists SOL and USDC even when the balances feed has no entry for them', () => {
    const rows = moveTokenRows([FIVE_USD]);
    assert.deepEqual(symbolsOf(rows), ['GOOD', 'SOL', 'USDC']);
    const sol = rows.find((token) => token.address === SOL_MINT);
    assert.equal(sol?.decimals, 9);
    assert.equal(sol?.symbol, 'SOL');
  });

  it('keeps the held entry for SOL and USDC when one exists', () => {
    const rows = moveTokenRows([SOL_HOLD, USDC_HOLD]);
    assert.deepEqual(symbolsOf(rows), ['USDC', 'SOL']);
    // The held entry, not the placeholder: the balance rides along.
    assert.equal(rows[0].usdValue, 12);
    assert.equal(rows[1].usdValue, 0.02);
  });

  it('sorts by USD value highest first, with the held feed\'s symbol tie-break', () => {
    const a = held({ symbol: 'AAA', usdValue: 2 });
    const b = held({ symbol: 'BBB', usdValue: 2 });
    const c = held({ symbol: 'CCC', usdValue: 9 });
    const rows = moveTokenRows([a, b, c, SOL_HOLD]);
    assert.deepEqual(symbolsOf(rows), ['CCC', 'AAA', 'BBB', 'SOL', 'USDC']);
  });

  it('drops an unpriced token; a feed with nothing listable shows only the two featured rows', () => {
    const rows = moveTokenRows([UNPRICED]);
    assert.deepEqual(symbolsOf(rows), ['SOL', 'USDC']);
    assert.ok(!rows.some((token) => token.symbol === 'SPAM'));
  });

  it('answers an empty feed with the two featured rows', () => {
    assert.deepEqual(symbolsOf(moveTokenRows([])), ['SOL', 'USDC']);
  });
});

describe('walletSolBalanceUi + planMove: a wallet with no SOL cannot start a move that needs a Solana fee', () => {
  const polymarket: MovePlace = { kind: 'app', app: 'polymarket' };
  const phoenix: MovePlace = { kind: 'app', app: 'phoenix' };
  const sol: MovePlace = { kind: 'token', token: { address: SOL_MINT, symbol: 'SOL', name: 'Solana', decimals: 9 } };
  const usdc: MovePlace = { kind: 'token', token: { address: USDC_MINT, symbol: 'USDC', name: 'USD Coin', decimals: 6 } };
  const jup: MovePlace = { kind: 'token', token: held({ symbol: 'JUP', usdValue: 3 }) };
  const REFUSED = 'No SOL for network fees';

  const plan = (from: MovePlace, to: MovePlace, solBalanceUi: number | null) =>
    planMove({ from, to, amountUi: 3, amountUsd: 3, fromBalanceUi: 100, solBalanceUi });

  it('is unknown only while the balances load', () => {
    assert.equal(walletSolBalanceUi(null), null);
  });

  it('reads a missing SOL entry (a wallet that holds none) as 0, not unknown', () => {
    assert.equal(walletSolBalanceUi([]), 0);
    assert.equal(walletSolBalanceUi([USDC_HOLD]), 0);
  });

  it('reads an unreadable SOL entry as 0, so the check refuses instead of passing', () => {
    assert.equal(walletSolBalanceUi([held({ address: SOL_MINT, symbol: 'SOL', decimals: 9, balanceAtomic: 'oops' })]), 0);
    assert.equal(walletSolBalanceUi([held({ address: SOL_MINT, symbol: 'SOL', decimals: 9 })]), 0);
  });

  it('reads the SOL a wallet holds', () => {
    assert.equal(walletSolBalanceUi([held({ address: SOL_MINT, symbol: 'SOL', decimals: 9, balanceAtomic: '10000000' })]), 0.01);
  });

  it('with 0 SOL, every route that has a Solana step is refused up front', () => {
    const solBalance = walletSolBalanceUi([]);
    for (const [from, to] of [
      [polymarket, sol], // withdraw, then a swap
      [usdc, sol], // a swap
      [usdc, phoenix], // a deposit
      [polymarket, phoenix], // withdraw, then a deposit
      [phoenix, usdc], // a withdraw
      [jup, usdc], // a swap
    ] as [MovePlace, MovePlace][]) {
      const answer = plan(from, to, solBalance);
      assert.equal(answer.ok, false);
      if (!answer.ok) {
        assert.equal(answer.reason.line, REFUSED);
        assert.equal(answer.reason.needsSol, true); // the tile shows the address + copy button
        assert.equal(answer.reason.strong, 'Keep 0.005 SOL in your wallet');
      }
    }
  });

  it('with 0 SOL, Polymarket → Solana USDC is still allowed (a gasless withdraw, no Solana step)', () => {
    assert.equal(plan(polymarket, usdc, walletSolBalanceUi([])).ok, true);
  });

  it('while the balances still load, the check does not refuse (the panel waits on the data)', () => {
    assert.equal(plan(usdc, sol, walletSolBalanceUi(null)).ok, true);
  });

  it('with enough SOL the same routes go ahead', () => {
    const solBalance = walletSolBalanceUi([held({ address: SOL_MINT, symbol: 'SOL', decimals: 9, balanceAtomic: '50000000' })]);
    assert.equal(solBalance, 0.05);
    assert.equal(plan(polymarket, sol, solBalance).ok, true);
    assert.equal(plan(usdc, phoenix, solBalance).ok, true);
  });
});
