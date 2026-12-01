/**
 * Pure test for the Spot app view token rows (issue #844).
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/app-view/spot-token-list.test.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { spotTokenList } from './spot-token-list';
import { NO_DATA } from '@/lib/format';
import type { WalletSummary } from '@myboon/shared/wallet-summary';

function summaryWithSpot(spot: unknown): WalletSummary {
  return { solana: 'sol', evm: null, fetchedAt: '2026-01-01T00:00:00Z', apps: { spot } } as unknown as WalletSummary;
}

describe('spotTokenList', () => {
  it('keeps tokens of $1 or more, largest first, and counts them', () => {
    const list = spotTokenList(
      summaryWithSpot({
        status: 'ok',
        valueUsd: 5323.25,
        summary: {
          tokenCount: 4,
          tokens: [
            { mint: 'DUST000000', symbol: 'DUST', iconUrl: null, valueUsd: 0.4 },
            { mint: 'MINTB', symbol: 'JUP', iconUrl: null, valueUsd: 12.5 },
            { mint: 'MINTA', symbol: 'SOL', iconUrl: 'https://x/sol.png', valueUsd: 5310.25 },
            { mint: 'UNKNOWN', symbol: 'ABC', iconUrl: null, valueUsd: null },
          ],
        },
      }),
    );
    assert.equal(list?.countLine, '2 tokens · dust hidden');
    assert.equal(list?.total, '$5,323.25');
    assert.deepEqual(list?.rows.map((row) => [row.symbol, row.value]), [['SOL', '$5,310.25'], ['JUP', '$12.50']]);
  });

  it('draws the balance under each symbol in the frame\'s fq quantity format (#955)', () => {
    const list = spotTokenList(
      summaryWithSpot({
        status: 'ok',
        valueUsd: 4199.75,
        summary: {
          tokenCount: 4,
          tokens: [
            { mint: 'M1', symbol: 'BIG', iconUrl: null, balance: 4180.3, valueUsd: 4180.3 },
            { mint: 'M2', symbol: 'WHOLE', iconUrl: null, balance: 12, valueUsd: 5 },
            { mint: 'M3', symbol: 'FRAC', iconUrl: null, balance: 12.5, valueUsd: 5 },
            { mint: 'M4', symbol: 'SUB1', iconUrl: null, balance: 0.05, valueUsd: 9.45 },
          ],
        },
      }),
    );
    // fq: 1,000 or more -> no decimals, thousands commas; 1 up to 1,000 -> up
    // to 2 decimals, always 2 when there is a fraction; under 1 -> plain.
    // Rows stay sorted by valueUsd largest first, not in summary order.
    assert.deepEqual(
      list?.rows.map((row) => [row.symbol, row.balance, row.value]),
      [
        ['BIG', '4,180', '$4,180.30'],
        ['SUB1', '0.05', '$9.45'],
        ['WHOLE', '12', '$5.00'],
        ['FRAC', '12.50', '$5.00'],
      ],
    );
  });

  it('gives no balance when unknown: null, or a summary served before the field existed', () => {
    const list = spotTokenList(
      summaryWithSpot({
        status: 'ok',
        valueUsd: 25,
        summary: {
          tokenCount: 2,
          tokens: [
            { mint: 'M1', symbol: 'NOBAL', iconUrl: null, balance: null, valueUsd: 12.5 },
            { mint: 'M2', symbol: 'OLD', iconUrl: null, valueUsd: 12.5 },
          ],
        },
      }),
    );
    assert.deepEqual(list?.rows.map((row) => [row.symbol, row.balance, row.value]), [
      ['NOBAL', null, '$12.50'],
      ['OLD', null, '$12.50'],
    ]);
  });

  it('falls back to a mint prefix for a missing symbol and to NO_DATA for an unknown total', () => {
    const list = spotTokenList(
      summaryWithSpot({ status: 'ok', valueUsd: null, summary: { tokenCount: 1, tokens: [{ mint: 'ExampleMint11', symbol: null, iconUrl: null, valueUsd: 12.5 }] } }),
    );
    assert.equal(list?.rows[0].symbol, 'Exam');
    assert.equal(list?.countLine, '1 token · dust hidden');
    assert.equal(list?.total, NO_DATA);
  });

  it('returns null without a summary or a spot answer', () => {
    assert.equal(spotTokenList(null), null);
    assert.equal(spotTokenList(summaryWithSpot({ status: 'unavailable', valueUsd: null, summary: null })), null);
  });
});
