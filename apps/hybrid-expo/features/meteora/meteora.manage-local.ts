import type { MeteoraPoolDetail, MeteoraSdkClient } from '@myboon/shared/meteora';
import type { AddReview, ManageReview } from '../wallet/app-view/meteora-manage';
import { decimalToAtomic } from './meteora.form';
import { amountsFor, MANAGE_FEE_LIMIT_LAMPORTS } from './meteora.manage-amounts';
import type { ManageEstimate, ManageIntent } from './meteora.manage-estimate';

export { RemoveUnavailable } from './meteora.manage-amounts';

export type ManageSnapshot = Awaited<ReturnType<MeteoraSdkClient['readManageSnapshot']>>;
export const MANAGE_SNAPSHOT_TTL_MS = 60_000;

// The fee is the displayed limit. A fresh build must price all accounts,
// verify wallet funds and resolve the actual transaction count on swipe.
function displayCosts(snapshot: ManageSnapshot, pool: MeteoraPoolDetail) {
  const { wallet, poolAddress, data, mintX, mintY, mintDecimals, asOf } = snapshot;
  if (!wallet || data.owner.toBase58() !== wallet || poolAddress !== pool.address || !pool.approvedByMeteora
    || mintX !== pool.tokenX.address || mintY !== pool.tokenY.address
    || mintDecimals[mintX] !== pool.tokenX.decimals || mintDecimals[mintY] !== pool.tokenY.decimals) {
    throw new Error('Refresh your wallet and pool.');
  }
  return {
    displayOnly: true as const, asOf, mintDecimals, networkLamports: MANAGE_FEE_LIMIT_LAMPORTS,
    rentRequiredLamports: '0', temporaryRentLamports: '0', rentReturnedLamports: '0',
  };
}

export function localManageReview(
  snapshot: ManageSnapshot, pool: MeteoraPoolDetail, option: 'claim' | 'remove' | 'close', preset: number,
): ManageReview {
  const costs = displayCosts(snapshot, pool);
  const { wallet, poolAddress, positionAddress, data, lamports } = snapshot;
  if (option === 'remove' && ![25, 50, 75].includes(preset)) throw new Error('Choose a partial removal.');
  const claimAndClose = option === 'close';
  const removeBps = option === 'claim' ? 0 : claimAndClose ? 10_000 : preset * 100;
  const intent: ManageIntent = {
    wallet, positionAddress, poolAddress, removeBps, claimAndClose,
    action: option === 'claim' ? 'claim' : claimAndClose ? 'close_position' : 'remove_liquidity',
  };
  if (claimAndClose && (!Number.isSafeInteger(lamports) || lamports < 0)) throw new Error('Position rent unavailable.');
  const estimate: ManageEstimate = {
    ...intent, ...costs, ...amountsFor(intent, snapshot),
    lowerBinId: data.lowerBinId, upperBinId: data.upperBinId,
    transactionCount: 0, totalUsd: null, rentReturnedLamports: claimAndClose ? String(lamports) : '0',
  };
  if (option === 'claim' && !Object.values(estimate.tokenDeltas).some(value => BigInt(value) > 0n)) {
    throw new Error('Nothing to claim yet.');
  }
  const preview = { positionAddress, poolAddress, estimate, transactionCount: 0 };
  return {
    estimate,
    preview: option === 'claim'
      ? { ...preview, note: 'Claims fees and rewards without removing liquidity.' }
      : { ...preview, removeBps, claimAndClose },
  };
}

function atomic(value: string, decimals: number) {
  if (!value || /^0(?:\.0+)?$/.test(value)) return '0';
  return decimalToAtomic(value.startsWith('.') ? '0' + value : value, decimals);
}

export function depositSide(activeBinId: number, lower: number, upper: number) {
  if (!Number.isSafeInteger(activeBinId)) throw new Error('Refresh the active bin to add funds.');
  return activeBinId < lower ? 'x' : activeBinId > upper ? 'y' : 'both';
}

export function validateDepositSide(
  pool: MeteoraPoolDetail, activeBinId: number, lower: number, upper: number, x: string, y: string,
) {
  const side = depositSide(activeBinId, lower, upper);
  if ((side === 'x' && BigInt(y) !== 0n) || (side === 'y' && BigInt(x) !== 0n)) {
    const symbol = side === 'x' ? pool.tokenX.symbol : pool.tokenY.symbol;
    throw new Error('This range currently accepts only ' + symbol + '.');
  }
}

export function localDepositReview(
  snapshot: ManageSnapshot, pool: MeteoraPoolDetail, x: string, y: string,
  balances?: { x: string | null; y: string | null },
): AddReview {
  const costs = displayCosts(snapshot, pool);
  const { wallet, positionAddress, poolAddress, data, mintX, mintY } = snapshot;
  const tokenXAtomic = atomic(x, pool.tokenX.decimals);
  const tokenYAtomic = atomic(y, pool.tokenY.decimals);
  if (tokenXAtomic === '0' && tokenYAtomic === '0') throw new Error('Enter an amount.');
  validateDepositSide(pool, snapshot.activeBinId, data.lowerBinId, data.upperBinId, tokenXAtomic, tokenYAtomic);
  for (const [token, amount, available] of [
    [pool.tokenX, tokenXAtomic, balances?.x],
    [pool.tokenY, tokenYAtomic, balances?.y],
  ] as const) {
    if (available != null && BigInt(amount) > BigInt(atomic(available, token.decimals))) {
      throw new Error(`Insufficient ${token.address === 'So11111111111111111111111111111111111111112' ? 'SOL' : token.symbol} balance.`);
    }
  }
  const estimate = {
    ...costs,
    tokenDeltas: { [mintX]: String(-BigInt(tokenXAtomic)), [mintY]: String(-BigInt(tokenYAtomic)) },
    mintDecimals: { [mintX]: pool.tokenX.decimals, [mintY]: pool.tokenY.decimals },
  };
  return {
    estimate,
    preview: {
      walletAddress: wallet, positionAddress, poolAddress, strategy: 'spot',
      lowerBinId: data.lowerBinId, upperBinId: data.upperBinId,
      tokenXAtomic, tokenYAtomic, transactionCount: 0, estimate,
    },
  };
}
