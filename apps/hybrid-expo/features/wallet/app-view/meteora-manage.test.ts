/**
 * Pure tests for the Meteora Manage context helpers (issue #917) and the
 * Manage sheet's outcome mapping (issue #1007).
 *
 * meteora-manage.ts imports types only, so these run under plain tsx next to
 * the other app-view tests — no React, no meteora client, no native modules.
 * No hook test: useMeteoraPool is device-checked by the Manage sheet (issue
 * #903).
 *
 * Run: pnpm --filter hybrid-expo test:wallet
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { MeteoraPoolDetail } from '@myboon/shared/meteora';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import type { useWallet } from '@/hooks/useWallet';
import type { MeteoraExecuteResult } from '@/features/meteora/meteora.form';
import {
  buildMeteoraPrepareContext,
  manageDollarLine,
  manageOutcome,
  manageSwipeLabel,
  toMeteoraPositionSummary,
  type ManageOption,
} from './meteora-manage';

type WalletHook = ReturnType<typeof useWallet>;

const SOL = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';

function positionAt(address: string, outOfRange: boolean | null): WalletMeteoraPosition {
  return {
    address,
    poolAddress: `pool-${address}`,
    poolName: 'SOL/USDC',
    minPrice: 100,
    maxPrice: 200,
    lowerBinId: 8388608,
    upperBinId: 8388650,
    outOfRange,
    pnlUsd: 1.5,
    pnlPct: 0.4,
    feeTvl24hPct: 0.2,
    poolUnclaimedFeesUsd: 3.25,
  };
}

const FRESHNESS = {
  state: 'fresh',
  source: 'meteora_data_api',
  servedAt: '2026-11-25T00:00:00.000Z',
  ageMs: 0,
} as const;

// Minimal shape on purpose: the contract is passthrough ("the pool it was
// given, not a constructed one"), so identity of the passed object is what
// the test pins.
const POOL = {
  address: 'pool-1',
  binStep: 10,
} as MeteoraPoolDetail;

interface WalletFixture {
  connected: boolean;
  address: string | null;
  source: string;
  isPreparing: boolean;
  signAndSendTransaction: ((transaction: unknown) => Promise<unknown>) | null;
  connection: unknown;
}

/**
 * The helpers read a structural subset of the hook's union branches, so the
 * cast stays honest — no branch field is invented here.
 */
function walletAt(fixture: WalletFixture): WalletHook {
  return fixture as unknown as WalletHook;
}

describe('toMeteoraPositionSummary', () => {
  it('maps an in-range position', () => {
    const summary = toMeteoraPositionSummary(positionAt('pos-1', false));
    assert.deepEqual(summary, {
      positionAddress: 'pos-1',
      poolAddress: 'pool-pos-1',
      lowerBinId: 8388608,
      upperBinId: 8388650,
      activeBinId: null,
      isOutOfRange: false,
    });
  });

  it('maps an out-of-range position', () => {
    const summary = toMeteoraPositionSummary(positionAt('pos-2', true));
    assert.equal(summary.positionAddress, 'pos-2');
    assert.equal(summary.poolAddress, 'pool-pos-2');
    assert.equal(summary.lowerBinId, 8388608);
    assert.equal(summary.upperBinId, 8388650);
    assert.equal(summary.isOutOfRange, true);
    assert.equal(summary.activeBinId, null);
  });

  it('passes an unknown range through as null, not false', () => {
    assert.equal(toMeteoraPositionSummary(positionAt('pos-3', null)).isOutOfRange, null);
  });
});

describe('buildMeteoraPrepareContext', () => {
  it('returns the pool it was given, with the real freshness and wallet address', () => {
    const context = buildMeteoraPrepareContext(POOL, FRESHNESS, walletAt({
      connected: true,
      address: SOL,
      source: 'mwa',
      isPreparing: false,
      signAndSendTransaction: null,
      connection: { rpc: 'fake' },
    }));
    assert.strictEqual(context.pool, POOL);
    assert.strictEqual(context.poolFreshness, FRESHNESS);
    assert.equal(context.walletAddress, SOL);
    assert.deepEqual(context.connection, { rpc: 'fake' });
  });

  it('maps a signing wallet the way the market sheet does: the wrapper calls through', async () => {
    const sent: unknown[] = [];
    const context = buildMeteoraPrepareContext(POOL, FRESHNESS, walletAt({
      connected: true,
      address: SOL,
      source: 'mwa',
      isPreparing: false,
      signAndSendTransaction: async (transaction: unknown) => {
        sent.push(transaction);
        return 'sig-1';
      },
      connection: null,
    }));
    assert.equal(typeof context.wallet.signAndSendTransaction, 'function');
    await context.wallet.signAndSendTransaction?.('tx-1');
    assert.deepEqual(sent, ['tx-1']);
  });

  it('maps a wallet that cannot sign-and-send to null, keeping its state', () => {
    const context = buildMeteoraPrepareContext(POOL, FRESHNESS, walletAt({
      connected: false,
      address: null,
      source: 'privy',
      isPreparing: true,
      signAndSendTransaction: null,
      connection: null,
    }));
    assert.strictEqual(context.wallet.signAndSendTransaction, null);
    assert.equal(context.wallet.connected, false);
    assert.equal(context.wallet.address, null);
    assert.equal(context.wallet.source, 'privy');
    assert.equal(context.wallet.isPreparing, true);
    assert.equal(context.walletAddress, null);
  });
});

describe('manageOutcome', () => {
  const cancelled = 'Wallet approval was cancelled. Your position is unchanged.';
  const syncing = 'Confirmed on-chain — syncing Meteora state.';
  const partial = 'An earlier transaction confirmed, but the remaining steps need recovery.';
  const submitted = 'Transaction submitted; confirmation is still being checked.';

  it('confirmed closes the sheet and reloads, with no note', () => {
    const result: MeteoraExecuteResult = { state: 'confirmed', message: 'Claimed fees.' };
    assert.deepEqual(manageOutcome(result), { close: true, reload: true, message: null, lock: false });
  });

  it('cancelled keeps the sheet open with the message, no reload, locked until Retry', () => {
    const result: MeteoraExecuteResult = { state: 'cancelled', message: cancelled };
    assert.deepEqual(manageOutcome(result), { close: false, reload: false, message: cancelled, lock: true });
  });

  it('syncing keeps the sheet open with the message, reloads and locks', () => {
    const result: MeteoraExecuteResult = { state: 'syncing', message: syncing };
    assert.deepEqual(manageOutcome(result), { close: false, reload: true, message: syncing, lock: true });
  });

  it('partial keeps the sheet open with the message, reloads and locks', () => {
    const result: MeteoraExecuteResult = { state: 'partial', message: partial };
    assert.deepEqual(manageOutcome(result), { close: false, reload: true, message: partial, lock: true });
  });

  it('submitted keeps the sheet open with the message, reloads and locks', () => {
    const result: MeteoraExecuteResult = { state: 'submitted', message: submitted };
    assert.deepEqual(manageOutcome(result), { close: false, reload: true, message: submitted, lock: true });
  });
});

describe('manageDollarLine', () => {
  const line = (
    option: ManageOption,
    overrides: Partial<{ feesUsd: number | null; valueUsd: number | null; preset: number }> = {},
  ): string =>
    manageDollarLine(option, {
      feesUsd: 3.25,
      valueUsd: 12.4,
      preset: 50,
      ...overrides,
    });

  it('claim fees: about the unclaimed fees', () => {
    assert.equal(line('claim'), 'About $3.25');
  });

  it('claim fees with unknown fees: the no-data glyph, never a guess', () => {
    assert.equal(line('claim', { feesUsd: null }), 'About —');
  });

  it('remove: about the value at the preset, with the fees note', () => {
    assert.equal(
      line('remove'),
      'About $6.20 from this position. Unclaimed fees stay until you claim them.',
    );
  });

  it('remove at 25% and 75%: the value scales with the preset', () => {
    assert.equal(
      line('remove', { preset: 25 }),
      'About $3.10 from this position. Unclaimed fees stay until you claim them.',
    );
    assert.equal(
      line('remove', { preset: 75 }),
      'About $9.30 from this position. Unclaimed fees stay until you claim them.',
    );
  });

  it('remove at Max: about the full value', () => {
    assert.equal(
      line('remove', { preset: 100 }),
      'About $12.40 from this position. Unclaimed fees stay until you claim them.',
    );
  });

  it('remove with an unknown value: the no-data glyph', () => {
    assert.equal(
      line('remove', { valueUsd: null }),
      'About — from this position. Unclaimed fees stay until you claim them.',
    );
  });

  it('claim and close: about the value alone, plus fees and the deposit named in the words', () => {
    assert.equal(
      line('close'),
      'About $12.40 from this position, plus fees and the deposit.',
    );
  });

  it('claim and close: the fees are not added into the number, known or unknown', () => {
    assert.equal(
      line('close', { feesUsd: null }),
      'About $12.40 from this position, plus fees and the deposit.',
    );
  });

  it('claim and close with an unknown value: the no-data glyph', () => {
    assert.equal(
      line('close', { valueUsd: null, feesUsd: null }),
      'About — from this position, plus fees and the deposit.',
    );
  });
});

describe('manageSwipeLabel', () => {
  it('claim fees: swipe to claim', () => {
    assert.equal(manageSwipeLabel('claim', 50), 'Swipe to claim');
  });

  it('remove: the chosen percent in the label', () => {
    assert.equal(manageSwipeLabel('remove', 25), 'Swipe to remove 25%');
    assert.equal(manageSwipeLabel('remove', 50), 'Swipe to remove 50%');
    assert.equal(manageSwipeLabel('remove', 75), 'Swipe to remove 75%');
  });

  it('remove at Max: swipe to remove 100%', () => {
    assert.equal(manageSwipeLabel('remove', 100), 'Swipe to remove 100%');
  });

  it('claim and close: swipe to claim and close', () => {
    assert.equal(manageSwipeLabel('close', 50), 'Swipe to claim and close');
  });
});
