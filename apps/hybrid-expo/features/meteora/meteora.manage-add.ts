import type { MeteoraPoolDetail, MeteoraSdkClient } from '@myboon/shared/meteora';
import { ACCOUNT_SIZE, ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, NATIVE_MINT,
  TOKEN_PROGRAM_ID, unpackAccount } from '@solana/spl-token';
import { PublicKey, type Connection } from '@solana/web3.js';
import type { MeteoraAddLiquidityPreview } from './meteora.position-actions';
import { validateDepositSide } from './meteora.manage-local';
import type { ManageEstimate } from './meteora.manage-estimate';

export type AddEstimate = Pick<ManageEstimate, 'displayOnly' | 'asOf' | 'tokenDeltas' | 'mintDecimals' | 'networkLamports'
  | 'rentRequiredLamports' | 'rentReturnedLamports' | 'temporaryRentLamports'>;

function lamports(value: number | null) {
  if (value == null || !Number.isSafeInteger(value) || value < 0) throw new Error('SOL cost unavailable.');
  return BigInt(value);
}

// Price the exact fixed-range transaction again during execution. The existing
// execution controller still simulates and checks the wallet before approval.
export async function quoteAdd(
  sdk: Pick<MeteoraSdkClient, 'readManagePosition' | 'programId'>,
  connection: Connection, pool: MeteoraPoolDetail, preview: MeteoraAddLiquidityPreview,
) {
  const { positionAddress, walletAddress, poolAddress, lowerBinId, upperBinId, tokenXAtomic, tokenYAtomic } = preview;
  if (!walletAddress || pool.address !== poolAddress || lowerBinId == null || upperBinId == null
    || preview.strategy !== 'spot' || !pool.approvedByMeteora) throw new Error('Refresh the selected position.');
  const started = Date.now();
  const owner = new PublicKey(walletAddress);
  const { buildAddLiquidity, activeBinId, data, mintX, mintY, mintDecimals } = await sdk.readManagePosition(
    poolAddress, positionAddress, preview.estimate ? undefined : { wallet: walletAddress },
  );
  if (!data.owner.equals(owner) || data.lowerBinId !== lowerBinId || data.upperBinId !== upperBinId
    || pool.tokenX.address !== mintX || pool.tokenY.address !== mintY
    || pool.tokenX.decimals !== mintDecimals[mintX] || pool.tokenY.decimals !== mintDecimals[mintY]) {
    throw new Error('The owner, range or pool tokens changed. Refresh your position.');
  }
  validateDepositSide(pool, activeBinId, lowerBinId, upperBinId, tokenXAtomic, tokenYAtomic);
  const unsupported = new Error('Cannot verify the deposit transaction costs.');
  const mints = [mintX, mintY].map(key => new PublicKey(key));
  const atas = mints.map(mint => getAssociatedTokenAddressSync(mint, owner));
  // The verified mints determine both token accounts. Their funding and rent
  // checks can run during the SDK's transaction build.
  async function readFunding() {
    const [walletAccount, ...tokens] = await connection.getMultipleAccountsInfo([owner, ...atas], 'confirmed');
    if (!walletAccount || tokens.length !== 2) throw unsupported;
    const rent = tokens.includes(null) ? lamports(await connection.getMinimumBalanceForRentExemption(ACCOUNT_SIZE)) : 0n;
    return { walletAccount, tokens, rent };
  }
  const [bundle, { walletAccount, tokens, rent }] = await Promise.all([
    buildAddLiquidity({ strategy: preview.strategy, tokenXAtomic, tokenYAtomic }),
    readFunding(),
  ]);
  if (bundle.action !== 'add_liquidity' || bundle.resourceAddress !== positionAddress || bundle.poolAddress !== poolAddress
    || bundle.transactions.length !== 1 || bundle.additionalSigners.length) throw unsupported;
  const [tx] = bundle.transactions;
  const message = tx.compileMessage();
  // A second program instruction could create bin arrays and charge extra rent.
  if (!message.accountKeys[0]?.equals(owner) || message.header.numRequiredSignatures !== 1
    || tx.instructions.filter(ix => ix.programId.toBase58() === sdk.programId).length !== 1) throw unsupported;
  const fee = await connection.getFeeForMessage(message, 'confirmed');
  const network = lamports(fee.value);
  let required = 0n;
  let temporary = 0n;
  let returned = 0n;
  let nativeDeposit = 0n;
  for (const [index, mint] of mints.entries()) {
    const account = tokens[index];
    const address = atas[index];
    const amount = BigInt(index ? tokenYAtomic : tokenXAtomic);
    const balance = account ? unpackAccount(address, account).amount : 0n;
    if (!account && !tx.instructions.some(ix => ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)
      && ix.keys[1]?.pubkey.equals(address))) throw unsupported;
    if (mint.equals(NATIVE_MINT)) {
      if (balance || !tx.instructions.some(ix => ix.programId.equals(TOKEN_PROGRAM_ID) && ix.data[0] === 9
        && ix.keys[0]?.pubkey.equals(address) && ix.keys[1]?.pubkey.equals(owner))) throw unsupported;
      if (account) returned = lamports(account.lamports);
      else temporary = rent;
      nativeDeposit = amount;
    } else {
      if (amount > balance) throw new Error('Insufficient ' + (index ? pool.tokenY.symbol : pool.tokenX.symbol) + ' balance.');
      if (!account) required += rent;
    }
  }
  if (lamports(walletAccount.lamports) < network + nativeDeposit + required + temporary) {
    throw new Error('Insufficient SOL for this deposit, network fees and account rent.');
  }
  const asOf = new Date().toISOString();
  const estimate: AddEstimate = {
    asOf, mintDecimals: { [mintX]: mintDecimals[mintX], [mintY]: mintDecimals[mintY] },
    tokenDeltas: { [mintX]: String(-BigInt(tokenXAtomic)), [mintY]: String(-BigInt(tokenYAtomic)) },
    networkLamports: String(network), rentRequiredLamports: String(required),
    temporaryRentLamports: String(temporary), rentReturnedLamports: String(returned),
  };
  const previous = preview.estimate;
  const age = Date.now() - (previous ? Date.parse(previous.asOf) : started);
  if (!(age >= 0 && age < 30_000) || (previous && JSON.stringify({ ...previous, asOf }) !== JSON.stringify(estimate))) {
    throw new Error('Deposit estimate changed or expired. Review the amounts again.');
  }
  return { estimate, bundle };
}
