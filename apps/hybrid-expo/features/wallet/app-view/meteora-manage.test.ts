/**
 * Pure tests for the Meteora Manage context helpers (issue #917), the
 * Manage sheet's outcome mapping (issue #1007) and the result strip
 * (issue #1159).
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
import { meteoraPositionActionsAdapter } from '@/features/meteora/meteora.position-actions';
import { createSwipePreparation } from '@/features/meteora/meteora.swipe-preparation';
import { reviewForSwipe, MANAGE_FEE_LIMIT_SOL } from './meteora-manage';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import type { useWallet } from '@/hooks/useWallet';
import type { MeteoraExecuteResult } from '@/features/meteora/meteora.form';
import {
  buildMeteoraPrepareContext,
  manageDollarLine, manageNetUsd, reviewManage, reviewDeposit, reviewedMovement, manageSelectionKey, formatManageAmounts, netWalletAmounts, wrappedSol,
  manageOutcome,
  manageStrip,
  manageSwipeLabel,
  toMeteoraPositionSummary,
  type ManageOption,
  type ManageStripKind,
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
  signTransaction?: (transaction: unknown) => Promise<unknown>;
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

  it('passes through a sign-only wallet and rechecks the current account before sending', async () => {
    const fixture = {
      connected: true, address: SOL, source: 'privy', isPreparing: false, connection: null,
      signAndSendTransaction: null, signTransaction: async (tx: unknown) => ({ signed: tx }),
    };
    let current = walletAt(fixture);
    const context = buildMeteoraPrepareContext(POOL, FRESHNESS, current, () => current);
    assert.equal(context.wallet.signAndSendTransaction, null);
    assert.deepEqual(await context.wallet.signTransaction?.('tx'), { signed: 'tx' });
    current = walletAt({ ...fixture, connected: false, address: null });
    assert.equal(context.walletAddress, SOL);
    assert.equal(context.getWalletSnapshot?.().connected, false);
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

  it('confirmed reloads, no note, no lock; the sheet no longer closes itself (#1159)', () => {
    const result: MeteoraExecuteResult = { state: 'confirmed', message: 'Claimed fees.' };
    assert.deepEqual(manageOutcome(result), { reload: true, message: null, lock: false });
  });

  it('cancelled keeps the sheet open with the message, no reload, locked until Retry', () => {
    const result: MeteoraExecuteResult = { state: 'cancelled', message: cancelled };
    assert.deepEqual(manageOutcome(result), { reload: false, message: cancelled, lock: true });
  });

  it('syncing keeps the sheet open with the message, reloads and locks', () => {
    const result: MeteoraExecuteResult = { state: 'syncing', message: syncing };
    assert.deepEqual(manageOutcome(result), { reload: true, message: syncing, lock: true });
  });

  it('partial keeps the sheet open with the message, reloads and locks', () => {
    const result: MeteoraExecuteResult = { state: 'partial', message: partial };
    assert.deepEqual(manageOutcome(result), { reload: true, message: partial, lock: true });
  });

  it('submitted keeps the sheet open with the message, reloads and locks', () => {
    const result: MeteoraExecuteResult = { state: 'submitted', message: submitted };
    assert.deepEqual(manageOutcome(result), { reload: true, message: submitted, lock: true });
  });
});

describe('manageStrip', () => {
  const adapter = {
    confirmed: 'Claimed fees: 0.0008 SOL and 0.04 USDC.',
    cancelled: 'Wallet approval was cancelled. Your position is unchanged.',
    partial: 'Fees claimed, but the liquidity removal is still pending recovery.',
    syncing: 'Confirmed on-chain — syncing Meteora state.',
    submitted: 'Transaction submitted; confirmation is still being checked.',
    thrown: 'RPC request failed after two retries.',
  };

  const stripAt = (kind: ManageStripKind, option: ManageOption, preset: number, message: string) =>
    manageStrip(kind, { option, preset, message });

  it('confirmed claim: Done, the claim in the words, one Close, no locked swipe', () => {
    assert.deepEqual(stripAt('confirmed', 'claim', 50, adapter.confirmed), {
      title: 'Done',
      message: 'Claimed the fees. The tokens are in your wallet.',
      buttons: 'close',
      locked: false,
    });
  });

  it('confirmed remove: the chosen percent in the words, the amount never shown', () => {
    assert.deepEqual(stripAt('confirmed', 'remove', 50, adapter.confirmed), {
      title: 'Done',
      message: 'Removed 50%. The tokens are in your wallet.',
      buttons: 'close',
      locked: false,
    });
    assert.equal(stripAt('confirmed', 'remove', 100, adapter.confirmed).message, 'Removed 100%. The tokens are in your wallet.');
  });

  it('confirmed close: Closed the position, one Close, no locked swipe', () => {
    assert.deepEqual(stripAt('confirmed', 'close', 50, adapter.confirmed), {
      title: 'Done',
      message: 'Closed the position. The tokens are in your wallet.',
      buttons: 'close',
      locked: false,
    });
  });

  it('cancelled: Nothing changed with the fixed words, not the adapter message; Retry beside Close', () => {
    assert.deepEqual(stripAt('cancelled', 'remove', 50, adapter.cancelled), {
      title: 'Nothing changed',
      message: 'You cancelled in your wallet. Your money is safe.',
      buttons: 'retry',
      locked: false,
    });
  });

  it('thrown: Could not finish with the sheet\'s existing error text and the same two buttons', () => {
    assert.deepEqual(stripAt('thrown', 'claim', 50, adapter.thrown), {
      title: 'Could not finish',
      message: 'RPC request failed after two retries.',
      buttons: 'retry',
      locked: false,
    });
  });

  it('partial: Partly done with the adapter message, close-and-check, locked swipe', () => {
    assert.deepEqual(stripAt('partial', 'claim', 50, adapter.partial), {
      title: 'Partly done',
      message: adapter.partial,
      buttons: 'close-and-check',
      locked: true,
    });
  });

  it('syncing: Confirmed with the adapter message and the locked layout', () => {
    assert.deepEqual(stripAt('syncing', 'claim', 50, adapter.syncing), {
      title: 'Confirmed · Updating position',
      message: adapter.syncing,
      buttons: 'close-and-check',
      locked: true,
    });
  });

  it('submitted: the same strip as syncing, the adapter message carried untouched', () => {
    const syncing = stripAt('syncing', 'remove', 75, adapter.syncing);
    const submitted = stripAt('submitted', 'close', 50, adapter.submitted);
    assert.equal(submitted.title, 'Confirmation unknown');
    assert.equal(submitted.buttons, syncing.buttons);
    assert.equal(submitted.locked, syncing.locked);
    assert.equal(submitted.message, adapter.submitted);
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

describe('address-bound manage estimate', () => {
  const position = positionAt('1', false);
  const context = buildMeteoraPrepareContext(POOL, FRESHNESS, walletAt({
    connected: true, address: SOL, source: 'mwa', isPreparing: false,
    signAndSendTransaction: async () => { throw new Error('Unexpected prompt'); }, connection: null,
  }));
  const estimate = {
    wallet: SOL, positionAddress: position.address, poolAddress: position.poolAddress,
    asOf: new Date().toISOString(), transactionCount: 1, action: 'claim' as const, claimAndClose: false, removeBps: 0,
    lowerBinId: 1, upperBinId: 2, principal: {}, rewards: {}, remaining: {}, totalUsd: null,
    tokenDeltas: { [wrappedSol]: '4000', usdc: '1000012' }, mintDecimals: { usdc: 6 },
    fees: { [wrappedSol]: '4000', usdc: '1000012' },
    networkLamports: '5000', rentRequiredLamports: '0', temporaryRentLamports: '100', rentReturnedLamports: '0',
  };
  it('rejects an unquoted or display-only native Add before any wallet or API access', async () => {
    const { meteoraPositionActionsAdapter: actions } = await import('@/features/meteora/meteora.position-actions.native');
    const deposit = {
      positionAddress: position.address, walletAddress: SOL, poolAddress: position.poolAddress,
      strategy: 'spot' as const, transactionCount: 1, tokenXAtomic: '1', tokenYAtomic: '0',
    };
    // No valid context is required to reject a missing execution estimate.
    const empty = {} as typeof context;
    for (const adapter of [actions, actions.forSwipe!()]) {
      await assert.rejects(adapter.executeAdd(empty, deposit), /Review the deposit again/);
      await assert.rejects(adapter.executeAdd(empty, {
        ...deposit, estimate: { ...estimate, displayOnly: true },
      }), /Review the deposit again/);
    }
  });
  it('reviews both deposit sides at exact precision and binds Spot to the original range', async () => {
    const depositContext = { ...context, pool: {
      ...POOL, approvedByMeteora: true,
      tokenX: { ...POOL.tokenX, address: wrappedSol, decimals: 9 },
      tokenY: { ...POOL.tokenY, address: 'usdc', decimals: 6 },
    } };
    const prepared = {
      positionAddress: position.address, walletAddress: SOL, poolAddress: position.poolAddress,
      lowerBinId: position.lowerBinId, upperBinId: position.upperBinId, strategy: 'spot' as const,
      transactionCount: 1, tokenXAtomic: '1', tokenYAtomic: '1230000',
      estimate: { ...estimate, mintDecimals: { [wrappedSol]: 9, usdc: 6 },
        tokenDeltas: { [wrappedSol]: '-1', usdc: '-1230000' } },
    };
    let calls = 0;
    const adapter = { prepareAdd: async (_context: unknown, _position: unknown, amounts: unknown) => {
      calls++;
      assert.deepEqual(amounts, { tokenXAtomic: '1', tokenYAtomic: '1230000' });
      return prepared;
    } };
    for (const invalid of ['0.0000000001', '-1', '1e3']) {
      await assert.rejects(reviewDeposit(adapter, depositContext, position, invalid, '1.23'));
    }
    await assert.rejects(reviewDeposit(adapter, depositContext, position, '', ''), /Enter an amount/);
    const balances = { x: '0.000000001', y: '1.23' };
    await assert.rejects(reviewDeposit(adapter, depositContext, position, '8', '0.06', balances), /Insufficient SOL/);
    await assert.rejects(reviewDeposit(adapter, depositContext, position, '', '1.230001', balances), /Insufficient/);
    assert.equal(calls, 0);
    const read = () => reviewDeposit(adapter, depositContext, position, '.000000001', '1.23', balances);
    const result = await read();
    assert.deepEqual(reviewedMovement(result.estimate, depositContext.pool), { x: '0.000000001', y: '1.23' });
    assert.equal(netWalletAmounts(result.estimate)[wrappedSol], '-5001');
    assert.equal(netWalletAmounts(result.estimate).usdc, '-1230000');
    prepared.lowerBinId++;
    await assert.rejects(read(), /changed/);
    assert.equal(manageSwipeLabel('add', 50), 'Swipe to add funds');
    assert.match(manageStrip('confirmed', { option: 'add', preset: 50, message: '' }).message, /Added funds/);
  });
  it('prices net SOL, excludes temporary rent, and never treats missing rewards as worthless', () => {
    const prices = [{ mint: wrappedSol, usdPrice: 100 }, { mint: 'usdc', usdPrice: 1 }];
    assert.ok(Math.abs(manageNetUsd(estimate, prices)! - 0.999912) < 1e-10);
    assert.equal(manageNetUsd({ ...estimate, tokenDeltas: { reward: '1' } }, prices), null);
    assert.ok(manageNetUsd({ ...estimate, tokenDeltas: { usdc: '1' } }, prices)! < 0);
  });
  const preview = { estimate, positionAddress: position.address, poolAddress: position.poolAddress, transactionCount: 1, note: '' };
  const adapter = {
    prepareClaim: async () => preview,
    prepareRemove: async (_context: unknown, _position: unknown, removeBps: number, claimAndClose: boolean) => ({
      ...preview, removeBps, claimAndClose, estimate: {
        ...estimate, removeBps, claimAndClose, action: claimAndClose ? 'close_position' as const : 'remove_liquidity' as const,
      },
    }),
  };
  const funds = async () => '0.000005100';
  it('keeps the fresh build scoped to one wallet, preview, action and swipe', async () => {
    const review = await reviewManage(adapter, context, position, 'claim', 50, funds);
    const bundle = { action: 'claim' as const, resourceAddress: position.address, poolAddress: position.poolAddress,
      transactions: [{} as import('@solana/web3.js').Transaction], additionalSigners: [] };
    const prepare = () => {
      const swipe = createSwipePreparation();
      swipe.save(context, review.preview, bundle);
      return swipe;
    };
    const valid = prepare();
    assert.equal(valid.take(context, review.preview, 'claim'), bundle);
    assert.throws(() => valid.take(context, review.preview, 'claim'));
    assert.throws(() => prepare().take(context, review.preview, 'close_position'));
    assert.throws(() => prepare().take({ ...context }, review.preview, 'claim'));
    assert.throws(() => prepare().take(context, { ...review.preview }, 'claim'));
    assert.throws(() => createSwipePreparation().save(context, {
      ...review.preview, estimate: { ...review.estimate, displayOnly: true },
    }, bundle));
  });
  it('requires another swipe for reduced proceeds or undisclosed costs and cancels a stale selection', async () => {
    const original = await reviewManage(adapter, context, position, 'claim', 50, funds);
    const displayed = { ...original, estimate: { ...estimate, displayOnly: true as const,
      networkLamports: '10000', transactionCount: 0, temporaryRentLamports: '0' } };
    const args = {
      context: { ...context, pool: { ...context.pool, approvedByMeteora: true } },
      position, option: 'claim' as const, preset: 50, amountX: '', amountY: '',
      displayed, costsKnown: false, getBalance: async () => '1', isCurrent: () => true,
    };
    const prepare = (overrides: Partial<typeof estimate>) => {
      const scoped = { ...meteoraPositionActionsAdapter,
        prepareClaim: async () => ({ ...preview, estimate: { ...estimate, ...overrides } }) };
      return { ...meteoraPositionActionsAdapter, forSwipe: () => scoped };
    };
    assert.equal(MANAGE_FEE_LIMIT_SOL, '0.00001');
    assert.equal((await reviewForSwipe({ ...args, actions: prepare({}) })).changed, false);
    const splitActions = prepare({ transactionCount: 2, networkLamports: '10000' });
    const split = await reviewForSwipe({ ...args, actions: splitActions });
    assert.equal(split.changed, true);
    assert.equal((await reviewForSwipe({ ...args, actions: splitActions, costsKnown: true, displayed: split.review })).changed, false);
    for (const change of [{ networkLamports: '10001' }, { rentRequiredLamports: '1' },
      { fees: { ...estimate.fees, usdc: '1' } }, { tokenDeltas: { ...estimate.tokenDeltas, usdc: '99999' } }]) {
      assert.equal((await reviewForSwipe({ ...args, actions: prepare(change) })).changed, true);
    }
    let current = true;
    await assert.rejects(reviewForSwipe({ ...args, actions: prepare({}), isCurrent: () => current,
      getBalance: async () => { current = false; return '1'; } }), /selection changed/);
    await assert.rejects(reviewForSwipe({ ...args, actions: prepare({ asOf: new Date(0).toISOString() }) }), /expired/);
  });
  it('prices the exact preview before a prompt and offsets network costs in SOL only', async () => {
    const review = await reviewManage(adapter, context, position, 'claim', 50, funds);
    assert.equal(review.preview, preview);
    assert.equal(formatManageAmounts(netWalletAmounts(review.estimate), review.estimate, { usdc: 'USDC' }),
      '−0.000001 SOL\n+1.000012 USDC');
    assert.equal(netWalletAmounts({ ...estimate, rentReturnedLamports: '1001' })[wrappedSol], '1');
  });
  it('keeps each removal distinct and reserves full withdrawal for closure', async () => {
    for (const preset of [25, 50, 75]) {
      const result = await reviewManage(adapter, context, position, 'remove', preset, funds);
      assert.equal(result.estimate.removeBps, preset * 100);
      assert.equal(result.estimate.claimAndClose, false);
    }
    await assert.rejects(reviewManage(adapter, context, position, 'remove', 100, funds), /partial/);
    assert.equal((await reviewManage(adapter, context, position, 'close', 25, funds)).estimate.removeBps, 10000);
  });
  it('keeps a late quote separate after changing wallet, action, tier, position or amount', async () => {
    const key = manageSelectionKey(SOL, position, 'remove', 50);
    const late = reviewManage(adapter, context, position, 'remove', 50, funds);
    const other = [
      manageSelectionKey('other', position, 'remove', 50), manageSelectionKey(SOL, position, 'claim', 50),
      manageSelectionKey(SOL, { ...position, poolAddress: 'tier' }, 'remove', 50),
      manageSelectionKey(SOL, { ...position, address: 'sibling' }, 'remove', 50), manageSelectionKey(SOL, position, 'remove', 25),
    ];
    await late;
    assert.ok(!other.includes(key));
  });
  it('requires funds up front and rejects empty fees, failed quotes and mismatches before retry', async () => {
    await assert.rejects(reviewManage(adapter, context, position, 'claim', 50, async () => '0.000005099'), /Insufficient/);
    await assert.rejects(reviewManage({ ...adapter, prepareClaim: async () => ({
      ...preview, estimate: { ...estimate, tokenDeltas: { usdc: '0' } },
    }) }, context, position, 'claim', 50, funds), /Nothing to claim/);
    await assert.rejects(reviewManage({ ...adapter, prepareClaim: async () => { throw new Error('RPC'); } },
      context, position, 'claim', 50, funds), /RPC/);
    await assert.rejects(reviewManage(adapter, context, { ...position, address: 'other' }, 'claim', 50, funds), /selection/);
    assert.equal((await reviewManage(adapter, context, position, 'claim', 50, funds)).estimate, estimate);
  });
});
