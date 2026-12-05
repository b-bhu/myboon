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
import { moveTokenRows } from './move-token-rows';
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
