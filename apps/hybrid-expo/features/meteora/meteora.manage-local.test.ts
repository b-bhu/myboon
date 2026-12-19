import assert from 'node:assert/strict';
import test from 'node:test';
import type { MeteoraPoolDetail } from '@myboon/shared/meteora';
import { matchesReview } from './meteora.manage-amounts';
import { localDepositReview, localManageReview, type ManageSnapshot } from './meteora.manage-local';

const pool = {
  address: 'pool', approvedByMeteora: true,
  tokenX: { address: 'x', decimals: 9, symbol: 'X' },
  tokenY: { address: 'y', decimals: 6, symbol: 'Y' },
} as MeteoraPoolDetail;

function fixture() {
  return {
    activeBinId: 0, wallet: 'wallet', poolAddress: 'pool', positionAddress: 'position', asOf: new Date().toISOString(),
    mintX: 'x', mintY: 'y', mintDecimals: { x: 9, y: 6, reward: 6 }, rewardMints: ['reward', null], lamports: 789,
    data: {
      owner: { toBase58: () => 'wallet' }, feeOwner: { toBase58: () => 'wallet' },
      lowerBinId: -1, upperBinId: 0, feeX: '9007199254740993', feeY: '1', rewardOne: '6', rewardTwo: '0',
      positionBinData: [
        { binId: -1, binLiquidity: '10', positionLiquidity: '7', binXAmount: '0', binYAmount: '100' },
        { binId: 0, binLiquidity: '10', positionLiquidity: '5', binXAmount: '1000', binYAmount: '0' },
      ],
    },
  } as unknown as ManageSnapshot;
}

test('one unsigned snapshot prices every tab and preset without builds or timestamp renewal', () => {
  const snapshot = fixture();
  const claim = localManageReview(snapshot, pool, 'claim', 50);
  assert.deepEqual(claim.estimate.tokenDeltas, { x: '9007199254740993', y: '1', reward: '6' });
  assert.deepEqual(claim.estimate.remaining, { x: '500', y: '70' });
  for (const [preset, x, y] of [[25, 100, 10], [50, 200, 30], [75, 300, 50]]) {
    const { estimate } = localManageReview(snapshot, pool, 'remove', preset);
    assert.deepEqual(estimate.tokenDeltas, { x: String(x), y: String(y) });
    assert.deepEqual(estimate.remaining, { x: String(500 - x), y: String(70 - y) });
    assert.equal(estimate.rentReturnedLamports, '0');
  }
  const close = localManageReview(snapshot, pool, 'close', 50);
  assert.deepEqual(close.estimate.tokenDeltas, { x: '9007199254741493', y: '71', reward: '6' });
  assert.equal(close.estimate.rentReturnedLamports, '789');
  const add = localDepositReview(snapshot, pool, '.000000001', '1.23');
  assert.deepEqual(add.estimate.tokenDeltas, { x: '-1', y: '-1230000' });
  assert.equal(add.preview.lowerBinId, -1);
  assert.equal(add.preview.upperBinId, 0);
  for (const { preview, estimate } of [claim, close, add]) {
    assert.equal(estimate.displayOnly, true);
    assert.equal(estimate.asOf, snapshot.asOf);
    assert.equal(estimate.networkLamports, '10000');
    assert.equal(preview.estimate, estimate);
    assert.equal(preview.transactionCount, 0);
  }
});

test('local display rejects mismatched identity, wrong range data, unsupported presets and invalid deposits', () => {
  const snapshot = fixture();
  assert.throws(() => localManageReview({ ...snapshot, wallet: 'other' }, pool, 'claim', 0), /Refresh/);
  assert.throws(() => localManageReview({ ...snapshot, mintY: 'other' }, pool, 'close', 0), /Refresh/);
  assert.throws(() => localManageReview(snapshot, pool, 'remove', 100), /partial/);
  assert.throws(() => localDepositReview(snapshot, pool, '', '0'), /amount/);
  assert.throws(() => localDepositReview(snapshot, pool, '', '.0000001'), /decimal/);
  assert.throws(() => localDepositReview(snapshot, pool, '', '2', { x: null, y: '1' }), /Insufficient Y/);
  snapshot.data.positionBinData.pop();
  assert.throws(() => localManageReview(snapshot, pool, 'close', 0), /range/);
});

test('out-of-range deposits only accept the side supported by the active bin', () => {
  const snapshot = fixture();
  const add = (activeBinId: number, x: string, y: string) =>
    localDepositReview({ ...snapshot, activeBinId }, pool, x, y);
  assert.throws(() => add(-2, '1', '1'), /only X/);
  assert.throws(() => add(1, '1', ''), /only Y/);
  assert.throws(() => add(NaN, '1', ''), /active bin/);
  assert.equal(add(-2, '1', '').preview.tokenYAtomic, '0');
  assert.equal(add(1, '', '1').preview.tokenXAtomic, '0');
});

test('empty and sub-unit amounts cannot be withdrawn, but an empty account can close', () => {
  const snapshot = fixture();
  snapshot.data.positionBinData = snapshot.data.positionBinData.map(bin => ({ ...bin, positionLiquidity: '1' }));
  assert.throws(() => localManageReview(snapshot, pool, 'remove', 25), /returns no tokens/);
  snapshot.data.positionBinData = snapshot.data.positionBinData.map(bin => ({ ...bin, positionLiquidity: '0' }));
  assert.throws(() => localManageReview(snapshot, pool, 'remove', 25), /No liquidity/);
  assert.equal(localManageReview(snapshot, pool, 'close', 25).estimate.rentReturnedLamports, '789');
});

test('remove accepts reserve rounding only when shares and payout match in full', () => {
  const review = (reserve: string, shares = '4') => {
    const snapshot = fixture();
    Object.assign(snapshot.data.positionBinData[0], { binLiquidity: '8', positionLiquidity: shares, binYAmount: reserve });
    return localManageReview(snapshot, pool, 'remove', 25).estimate;
  };
  const original = review('10');
  const repriced = review('11');
  assert.notDeepEqual(original.remaining, repriced.remaining);
  assert.deepEqual(original.principal, repriced.principal);
  assert.equal(matchesReview(original, repriced), true);
  assert.equal(matchesReview(original, review('10', '5')), false);
  assert.equal(matchesReview(original, review('16')), false);
  assert.equal(matchesReview(original, { ...original, positionShares: undefined }), false);
});
