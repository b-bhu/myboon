import type { MeteoraSdkClient } from '@myboon/shared/meteora';
import type { ManageEstimate, ManageIntent } from './meteora.manage-estimate';

type Snapshot = Awaited<ReturnType<MeteoraSdkClient['readManagePosition']>>;
type Amounts = Record<string, string>;

export class RemoveUnavailable extends Error {
  constructor(readonly reason: 'empty' | 'dust') {
    super(reason === 'empty' ? 'No liquidity to remove.'
      : 'This percentage returns no tokens. Choose a larger amount or close the position.');
  }
}

export const MANAGE_FEE_LIMIT_LAMPORTS = '10000';

export function raw(value: { toString(): string } | undefined): bigint {
  const digits = value?.toString();
  if (!digits || !/^\d+$/.test(digits)) throw new Error('Position amounts are unavailable.');
  return BigInt(digits);
}

function credit(amounts: Amounts, mint: string, value: bigint) {
  amounts[mint] = (BigInt(amounts[mint] ?? '0') + value).toString();
}

export function amountsFor(intent: ManageIntent, snapshot: Pick<Snapshot, 'mintX' | 'mintY' | 'rewardMints' | 'data'>) {
  const { mintX, mintY, rewardMints, data } = snapshot;
  const principal: Amounts = {};
  const remaining: Amounts = {};
  const positionShares: string[] = [];
  const fees: Amounts = {};
  const rewards: Amounts = {};
  if (!data.positionBinData.length || data.positionBinData.length !== data.upperBinId - data.lowerBinId + 1) {
    throw new Error('Incomplete position range.');
  }
  for (const [i, bin] of data.positionBinData.entries()) {
    const supply = raw(bin.binLiquidity);
    const shares = raw(bin.positionLiquidity);
    if (shares > supply || bin.binId !== data.lowerBinId + i) throw new Error('Inconsistent bin balances.');
    // Burn whole shares first. Each reserve pays out independently per bin.
    if (intent.action === 'remove_liquidity') positionShares.push(shares.toString());
    const burn = shares * BigInt(intent.removeBps) / 10_000n;
    for (const [mint, reserve] of [[mintX, raw(bin.binXAmount)], [mintY, raw(bin.binYAmount)]] as const) {
      const received = supply ? reserve * burn / supply : 0n;
      credit(principal, mint, received);
      const left = supply === burn ? 0n : (reserve - received) * (shares - burn) / (supply - burn);
      credit(remaining, mint, left);
    }
  }
  if (intent.action !== 'remove_liquidity') {
    if (!['11111111111111111111111111111111', intent.wallet].includes(data.feeOwner.toBase58())) {
      throw new Error('The position pays fees to a different wallet.');
    }
    credit(fees, mintX, raw(data.feeX));
    credit(fees, mintY, raw(data.feeY));
    for (const [index, reward] of [data.rewardOne, data.rewardTwo].entries()) {
      const value = raw(reward);
      const mint = rewardMints[index];
      if (mint) credit(rewards, mint, value);
      else if (value) throw new Error('Reward mint is unavailable.');
    }
  }
  const tokenDeltas: Amounts = {};
  for (const group of [principal, fees, rewards]) {
    for (const [mint, value] of Object.entries(group)) credit(tokenDeltas, mint, BigInt(value));
  }
  if (intent.action === 'remove_liquidity') {
    if (!positionShares.some(shares => shares !== '0')) throw new RemoveUnavailable('empty');
    if (!Object.values(principal).some(value => BigInt(value) > 0n)) {
      throw new RemoveUnavailable('dust');
    }
    return { principal, fees, rewards, tokenDeltas, remaining, positionShares: positionShares.join(',') };
  }
  return { principal, fees, rewards, tokenDeltas, remaining };
}

export function matchesReview(review: ManageEstimate, current: ManageEstimate) {
  const fixed = [
    'wallet', 'poolAddress', 'positionAddress', 'action', 'removeBps', 'claimAndClose',
    'transactionCount', 'lowerBinId', 'upperBinId', 'networkLamports', 'rentReturnedLamports',
    'rentRequiredLamports', 'temporaryRentLamports',
  ] as const;
  if (fixed.some(key => review[key] !== current[key])) return false;
  // A percentage burns shares in each bin. Require the same share distribution
  // and exact payout, even when trades change the valuation of what remains.
  if (current.action === 'remove_liquidity' &&
    (!review.positionShares || review.positionShares !== current.positionShares)) return false;
  // Fees and rewards may accrue between review and signing. Check each
  // component separately so extra rewards cannot mask lost fees or principal.
  for (const key of ['mintDecimals', 'principal', 'remaining', 'fees', 'rewards', 'tokenDeltas'] as const) {
    if (key === 'remaining' && current.action !== 'close_position') continue;
    const before = review[key];
    const after = current[key];
    if (Object.keys(before).length !== Object.keys(after).length) return false;
    for (const mint of Object.keys(before)) {
      if (after[mint] === undefined) return false;
      if (key === 'fees' || key === 'rewards' || key === 'tokenDeltas') {
        if (BigInt(after[mint]) < BigInt(before[mint])) return false;
      } else if (after[mint] !== before[mint]) return false;
    }
  }
  return true;
}
