/**
 * Pure test for the Spot app view token rows (issue #844).
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/app-view/spot-token-list.test.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { spotTokenList, formatSpotPrice } from './spot-token-list';
import { NO_DATA } from '@/lib/format';
import type { WalletSummary } from '@myboon/shared/wallet-summary';

function summaryWithSpot(spot: unknown): WalletSummary {
  return {
    solana: 'sol',
    evm: null,
    fetchedAt: '2026-01-01T00:00:00Z',
    apps: { spot },
  } as unknown as WalletSummary;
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
            {
              mint: 'DUST000000',
              symbol: 'DUST',
              iconUrl: null,
              valueUsd: 0.4,
            },
            { mint: 'MINTB', symbol: 'JUP', iconUrl: null, valueUsd: 12.5 },
            {
              mint: 'MINTA',
              symbol: 'SOL',
              iconUrl: 'https://x/sol.png',
              valueUsd: 5310.25,
            },
            { mint: 'UNKNOWN', symbol: 'ABC', iconUrl: null, valueUsd: null },
          ],
        },
      }),
    );
    assert.equal(list?.countLine, '3 tokens · dust hidden');
    assert.equal(list?.total, '$5,323.25');
    assert.deepEqual(
      list?.rows.map((row) => [row.symbol, row.value]),
      [
        ['SOL', '$5,310.25'],
        ['JUP', '$12.50'],
        ['ABC', 'Unpriced'],
      ],
    );
  });

  it('keeps unpriced holdings visible after priced tokens, without calling them zero', () => {
    const list = spotTokenList(
      summaryWithSpot({
        status: 'partial',
        valueUsd: 8,
        summary: {
          tokenCount: 2,
          tokens: [
            {
              mint: 'UNKNOWN',
              symbol: 'ABC',
              iconUrl: null,
              balance: 3,
              priceUsd: null,
              valueUsd: null,
            },
            {
              mint: 'KNOWN',
              symbol: 'DEF',
              iconUrl: null,
              balance: 2,
              priceUsd: 4,
              valueUsd: 8,
            },
          ],
        },
      }),
    );
    assert.deepEqual(
      list?.rows.map((row) => [row.symbol, row.balance, row.line, row.value]),
      [
        ['DEF', '2', '2 · $4.00', '$8.00'],
        ['ABC', '3', '3', 'Unpriced'],
      ],
    );
  });

  it("draws the balance under each symbol in the frame's fq quantity format (#955)", () => {
    const list = spotTokenList(
      summaryWithSpot({
        status: 'ok',
        valueUsd: 4199.75,
        summary: {
          tokenCount: 4,
          tokens: [
            {
              mint: 'M1',
              symbol: 'BIG',
              iconUrl: null,
              balance: 4180.3,
              valueUsd: 4180.3,
            },
            {
              mint: 'M2',
              symbol: 'WHOLE',
              iconUrl: null,
              balance: 12,
              valueUsd: 5,
            },
            {
              mint: 'M3',
              symbol: 'FRAC',
              iconUrl: null,
              balance: 12.5,
              valueUsd: 5,
            },
            {
              mint: 'M4',
              symbol: 'SUB1',
              iconUrl: null,
              balance: 0.05,
              valueUsd: 9.45,
            },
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

  it('pairs the fq balance and the frame price into the small mono line (#956)', () => {
    const list = spotTokenList(
      summaryWithSpot({
        status: 'ok',
        valueUsd: 7155.3,
        summary: {
          tokenCount: 4,
          tokens: [
            {
              mint: 'SOLMINT',
              symbol: 'SOL',
              iconUrl: null,
              balance: 12,
              priceUsd: 157.42,
              valueUsd: 1889.04,
            },
            {
              mint: 'USDCMINT',
              symbol: 'USDC',
              iconUrl: null,
              balance: 4180.3,
              priceUsd: 1,
              valueUsd: 4180.3,
            },
            {
              mint: 'JUPMINT',
              symbol: 'JUP',
              iconUrl: null,
              balance: 1420,
              priceUsd: 0.62,
              valueUsd: 880.4,
            },
            {
              mint: 'BONKMINT',
              symbol: 'BONK',
              iconUrl: null,
              balance: 8222400,
              priceUsd: 0.000025,
              valueUsd: 205.56,
            },
          ],
        },
      }),
    );
    // Frame "8. App view > Spot · token list": price at 1 or more is `usd`
    // money (2 decimals, thousands commas), under 1 "$" + the plain number.
    // Rows stay sorted by valueUsd largest first.
    assert.deepEqual(
      list?.rows.map((row) => [row.symbol, row.line]),
      [
        ['USDC', '4,180 · $1.00'],
        ['SOL', '12 · $157.42'],
        ['JUP', '1,420 · $0.62'],
        ['BONK', '8,222,400 · $0.000025'],
      ],
    );
  });

  it('formats the price half: usd money at 1 or more, plain dollars under 1 (#956)', () => {
    assert.deepEqual([157.42, 1, 0.62, 0.000025].map(formatSpotPrice), [
      '$157.42',
      '$1.00',
      '$0.62',
      '$0.000025',
    ]);
  });

  it('gives no balance when unknown: null, or a summary served before the field existed', () => {
    const list = spotTokenList(
      summaryWithSpot({
        status: 'ok',
        valueUsd: 25,
        summary: {
          tokenCount: 2,
          tokens: [
            {
              mint: 'M1',
              symbol: 'NOBAL',
              iconUrl: null,
              balance: null,
              valueUsd: 12.5,
            },
            { mint: 'M2', symbol: 'OLD', iconUrl: null, valueUsd: 12.5 },
          ],
        },
      }),
    );
    assert.deepEqual(
      list?.rows.map((row) => [row.symbol, row.balance, row.value]),
      [
        ['NOBAL', null, '$12.50'],
        ['OLD', null, '$12.50'],
      ],
    );
  });

  it('drops the unknown half of the line: balance alone, price alone, or none (#956)', () => {
    const list = spotTokenList(
      summaryWithSpot({
        status: 'ok',
        valueUsd: 37.5,
        summary: {
          tokenCount: 4,
          tokens: [
            // Price unknown: the line is the balance alone.
            {
              mint: 'M1',
              symbol: 'NOPRICE',
              iconUrl: null,
              balance: 12,
              priceUsd: null,
              valueUsd: 25,
            },
            // A summary served before #956 (no priceUsd field) answers the same.
            {
              mint: 'M2',
              symbol: 'OLDBAL',
              iconUrl: null,
              balance: 12,
              valueUsd: 6.25,
            },
            // Balance unknown: the line is the price alone.
            {
              mint: 'M3',
              symbol: 'NOBAL',
              iconUrl: null,
              balance: null,
              priceUsd: 0.62,
              valueUsd: 3.75,
            },
            // Both unknown: no line.
            {
              mint: 'M4',
              symbol: 'NEITHER',
              iconUrl: null,
              balance: null,
              priceUsd: null,
              valueUsd: 2.5,
            },
          ],
        },
      }),
    );
    assert.deepEqual(
      list?.rows.map((row) => [row.symbol, row.line]),
      [
        ['NOPRICE', '12'],
        ['OLDBAL', '12'],
        ['NOBAL', '$0.62'],
        ['NEITHER', null],
      ],
    );
  });

  it('falls back to a mint prefix for a missing symbol and to NO_DATA for an unknown total', () => {
    const list = spotTokenList(
      summaryWithSpot({
        status: 'ok',
        valueUsd: null,
        summary: {
          tokenCount: 1,
          tokens: [
            {
              mint: 'ExampleMint11',
              symbol: null,
              iconUrl: null,
              valueUsd: 12.5,
            },
          ],
        },
      }),
    );
    assert.equal(list?.rows[0].symbol, 'Exam');
    assert.equal(list?.countLine, '1 token · dust hidden');
    assert.equal(list?.total, NO_DATA);
  });

  it('returns null without a summary or a spot answer', () => {
    assert.equal(spotTokenList(null), null);
    assert.equal(
      spotTokenList(
        summaryWithSpot({
          status: 'unavailable',
          valueUsd: null,
          summary: null,
        }),
      ),
      null,
    );
  });
});
