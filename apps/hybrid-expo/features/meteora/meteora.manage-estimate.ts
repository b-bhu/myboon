import type { MeteoraSdkClient, MeteoraTransactionBundle } from '@myboon/shared/meteora';
import { ComputeBudgetProgram, PublicKey, type Connection, type Transaction } from '@solana/web3.js';
import {
  ACCOUNT_SIZE, ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync,
  NATIVE_MINT, TOKEN_PROGRAM_ID, unpackAccount,
} from '@solana/spl-token';

type Snapshot = Awaited<ReturnType<MeteoraSdkClient['readManagePosition']>>;
type Amounts = Record<string, string>;
export type ManageIntent = {
  wallet: string;
  poolAddress: string;
  positionAddress: string;
  action: 'claim' | 'remove_liquidity' | 'close_position';
  removeBps: number;
  claimAndClose: boolean;
};
export type ManageEstimate = ManageIntent & {
  asOf: string;
  transactionCount: number;
  mintDecimals: Record<string, number>;
  lowerBinId: number;
  upperBinId: number;
  principal: Amounts;
  fees: Amounts;
  rewards: Amounts;
  tokenDeltas: Amounts;
  remaining: Amounts;
  networkLamports: string;
  rentReturnedLamports: string;
  rentRequiredLamports: string;
  temporaryRentLamports: string;
  totalUsd: number | null;
};

function raw(value: { toString(): string } | undefined): bigint {
  const digits = value?.toString();
  if (!digits || !/^\d+$/.test(digits)) throw new Error('Position amounts are unavailable.');
  return BigInt(digits);
}

function credit(amounts: Amounts, mint: string, value: bigint) {
  amounts[mint] = (BigInt(amounts[mint] ?? '0') + value).toString();
}

function amountsFor(intent: ManageIntent, snapshot: Snapshot) {
  const { mintX, mintY, rewardMints, data } = snapshot;
  const principal: Amounts = {};
  const remaining: Amounts = {};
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
    const burn = shares * BigInt(intent.removeBps) / 10_000n;
    for (const [mint, reserve] of [[mintX, raw(bin.binXAmount)], [mintY, raw(bin.binYAmount)]] as const) {
      const received = supply ? reserve * burn / supply : 0n;
      credit(principal, mint, received);
      const left = supply === burn ? 0n : (reserve - received) * (shares - burn) / (supply - burn);
      credit(remaining, mint, left);
    }
  }
  if (intent.action !== 'remove_liquidity') {
    if (![PublicKey.default.toBase58(), intent.wallet].includes(data.feeOwner.toBase58())) {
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
  return { principal, fees, rewards, tokenDeltas, remaining };
}

function lamports(value: number | null): bigint {
  if (value === null || !Number.isSafeInteger(value) || value < 0) throw new Error('Network cost is unavailable.');
  return BigInt(value);
}

async function costsFor(
  connection: Connection, programId: string, intent: ManageIntent, snapshot: Snapshot, bundle: MeteoraTransactionBundle, emptyClose: boolean,
) {
  const { wallet, action, positionAddress, poolAddress } = intent;
  const unsupported = new Error('Cannot verify the position transaction plan.');
  if (bundle.action !== action || bundle.resourceAddress !== positionAddress || bundle.poolAddress !== poolAddress
    || !bundle.transactions.length || bundle.additionalSigners.length) throw unsupported;
  const owner = new PublicKey(wallet);
  const wrapped = getAssociatedTokenAddressSync(NATIVE_MINT, owner);
  const seen = new Set<string>();
  const removed = new Set<number>();
  const created = new Map<string, PublicKey>();
  let unwrap = false;
  const messages: ReturnType<Transaction['compileMessage']>[] = [];
  for (const tx of bundle.transactions) {
    const message = tx.compileMessage();
    if (message.header.numRequiredSignatures !== 1 || !message.accountKeys[0]?.equals(owner)) throw unsupported;
    for (const ix of tx.instructions) {
      if (ix.programId.equals(ComputeBudgetProgram.programId)) continue;
      if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
        const address = ix.keys[1]?.pubkey;
        const mint = ix.keys[3]?.pubkey;
        if (!mint || !address?.equals(getAssociatedTokenAddressSync(mint, owner))
          || !ix.keys[2]?.pubkey.equals(owner) || ix.data[0] !== 1) throw unsupported;
        created.set(address.toBase58(), address);
        continue;
      }
      if (ix.programId.equals(TOKEN_PROGRAM_ID) && ix.data[0] === 9
        && ix.keys[0]?.pubkey.equals(wrapped) && ix.keys[1]?.pubkey.equals(owner)) {
        unwrap = true;
        continue;
      }
      if (ix.programId.toBase58() !== programId) throw unsupported;
      const layout = snapshot.instructionLayout.find(item =>
        item.discriminator.length === 8 && item.discriminator.every((v, i) => ix.data[i] === v));
      if (!layout) throw unsupported;
      const account = (name: string) => ix.keys[layout.accounts.indexOf(name)]?.pubkey.toBase58();
      if (account('position') !== positionAddress || account('sender') !== wallet) throw unsupported;
      if (layout.name === (emptyClose ? 'closePosition2' : 'closePositionIfEmpty')) {
        if (!intent.claimAndClose || account('rentReceiver') !== wallet) throw unsupported;
      } else {
        if (emptyClose || account('lbPair') !== poolAddress) throw unsupported;
        if (layout.name === 'removeLiquidityByRange2') {
          if (action === 'claim' || ix.data.readUInt16LE(16) !== intent.removeBps) throw unsupported;
          const first = ix.data.readInt32LE(8);
          const last = ix.data.readInt32LE(12);
          if (first > last || first < snapshot.data.lowerBinId || last > snapshot.data.upperBinId) throw unsupported;
          for (let id = first; id <= last; id++) {
            if (removed.has(id)) throw unsupported;
            removed.add(id);
          }
        } else if (layout.name === 'claimReward2' || layout.name === 'claimFee2') {
          if (action === 'remove_liquidity') throw unsupported;
          if (layout.name === 'claimReward2') seen.add('reward:' + account('rewardMint'));
        } else throw unsupported;
      }
      seen.add(layout.name);
    }
    messages.push(message);
  }
  if (action !== 'claim' && snapshot.data.positionBinData.some(bin =>
    raw(bin.positionLiquidity) > 0n && !removed.has(bin.binId))) throw unsupported;
  if (action === 'remove_liquidity' && !removed.size) throw unsupported;
  if (!emptyClose && action !== 'remove_liquidity' && (!seen.has('claimFee2')
    || snapshot.rewardMints.some(mint => mint && !seen.has('reward:' + mint)))) throw unsupported;
  if (intent.claimAndClose && !seen.has(emptyClose ? 'closePosition2' : 'closePositionIfEmpty')) throw unsupported;
  let returned = intent.claimAndClose ? lamports(snapshot.lamports) : 0n;
  let required = 0n;
  let temporary = 0n;
  if (unwrap && !created.has(wrapped.toBase58())) throw unsupported;
  const addresses = [...created.values()];
  const [fees, accounts] = await Promise.all([
    Promise.all(messages.map(message => connection.getFeeForMessage(message, 'confirmed'))),
    addresses.length ? connection.getMultipleAccountsInfo(addresses, 'confirmed') : [],
  ]);
  const network = fees.reduce((total, fee) => total + lamports(fee.value), 0n);
  if (accounts.length !== addresses.length) throw unsupported;
  const rent = accounts.some(account => account === null) ? lamports(await connection.getMinimumBalanceForRentExemption(ACCOUNT_SIZE)) : 0n;
  for (const [i, address] of addresses.entries()) {
    const account = accounts[i];
    if (unwrap && address.equals(wrapped)) {
      // Existing wrapped funds would also be unwrapped.
      if (account) {
        if (unpackAccount(address, account).amount !== 0n) throw unsupported;
        returned += lamports(account.lamports);
      } else temporary = rent;
    } else if (!account) required += rent;
  }
  return { temporaryRentLamports: String(temporary), networkLamports: String(network), rentReturnedLamports: String(returned), rentRequiredLamports: String(required) };
}

function matchesReview(review: ManageEstimate, current: ManageEstimate) {
  const fixed = [
    'wallet', 'poolAddress', 'positionAddress', 'action', 'removeBps', 'claimAndClose',
    'transactionCount', 'lowerBinId', 'upperBinId', 'networkLamports', 'rentReturnedLamports',
    'rentRequiredLamports', 'temporaryRentLamports',
  ] as const;
  if (fixed.some(key => review[key] !== current[key])) return false;
  // Fees and rewards may accrue between review and signing. Check each
  // component separately so extra rewards cannot mask lost fees or principal.
  for (const key of ['mintDecimals', 'principal', 'remaining', 'fees', 'rewards', 'tokenDeltas'] as const) {
    // Claim never burns shares. Trades can change the unwithdrawn token mix.
    if (key === 'remaining' && current.action === 'claim') continue;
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

export async function quoteManage(
  sdk: Pick<MeteoraSdkClient, 'programId' | 'readManagePosition' | 'buildRemoveLiquidity'>,
  connection: Connection, intent: ManageIntent, previous?: ManageEstimate,
  range?: Pick<ManageEstimate, 'lowerBinId' | 'upperBinId'>,
) {
  const { wallet, poolAddress, positionAddress, action, removeBps, claimAndClose } = intent;
  if (!Number.isInteger(removeBps) || removeBps < 0 || removeBps > 10000 || (action === 'claim') !== (removeBps === 0)
    || (action === 'close_position') !== claimAndClose || (claimAndClose && removeBps !== 10000)) {
    throw new Error('Invalid position action.');
  }
  const started = Date.now();
  const input = { walletAddress: wallet, poolAddress, positionAddress };
  const remove = (fromBinId: number, toBinId: number) =>
    sdk.buildRemoveLiquidity({ ...input, removeBps, claimAndClose, fromBinId, toBinId });
  // Only the unsigned review may use the list's range to start the SDK build
  // alongside the position read. It is discarded on mismatch or empty close.
  // The signing path always verifies first and constructs a new transaction.
  const reading = sdk.readManagePosition(poolAddress, positionAddress, previous ? undefined : { wallet });
  const preview = !previous && range && action !== 'claim'
    ? remove(range.lowerBinId, range.upperBinId).then(bundle => ({ bundle }), error => ({ error }))
    : undefined;
  const snapshot = await reading;
  const { owner, lowerBinId, upperBinId } = snapshot.data;
  if (owner.toBase58() !== wallet) throw new Error('The connected wallet does not own this position.');
  if (range && (lowerBinId !== range.lowerBinId || upperBinId !== range.upperBinId)) {
    throw new Error('Position range changed. Refresh the position.');
  }
  const amounts = amountsFor(intent, snapshot);
  // removeLiquidity needs an active bin. An empty account can return its
  // rent directly, but zero token amounts alone do not prove zero shares.
  const emptyClose = claimAndClose && snapshot.data.positionBinData.every(bin => raw(bin.positionLiquidity) === 0n)
    && Object.values(amounts.tokenDeltas).every(amount => BigInt(amount) === 0n);
  const prepared = emptyClose ? undefined : await preview;
  if (prepared && 'error' in prepared) throw prepared.error;
  const bundle = action === 'claim' ? await snapshot.buildClaim()
    : emptyClose ? await snapshot.buildClosePosition() : prepared?.bundle ?? await remove(lowerBinId, upperBinId);
  const costs = await costsFor(connection, sdk.programId, intent, snapshot, bundle, emptyClose);
  const estimate: ManageEstimate = {
    ...intent, asOf: new Date().toISOString(), lowerBinId, upperBinId, mintDecimals: snapshot.mintDecimals,
    transactionCount: bundle.transactions.length, ...amounts, ...costs, totalUsd: null,
  };
  if (Date.now() - started >= 30_000 || (previous && (
    !(Date.parse(previous.asOf) <= Date.now() && Date.now() - Date.parse(previous.asOf) < 30_000)
    || !matchesReview(previous, estimate)
  ))) throw new Error('Position estimate changed or expired. Review the updated amounts.');
  return { estimate, bundle };
}
