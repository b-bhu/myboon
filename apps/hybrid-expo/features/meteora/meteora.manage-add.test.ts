import test from 'node:test';
import assert from 'node:assert/strict';
import { PublicKey, Transaction, TransactionInstruction, type Connection } from '@solana/web3.js';
import { NATIVE_MINT, createCloseAccountInstruction, createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync } from '@solana/spl-token';
import type { MeteoraPoolDetail } from '@myboon/shared/meteora';
import { quoteAdd } from './meteora.manage-add';
import type { MeteoraAddLiquidityPreview } from './meteora.position-actions';

function setup() {
  const wallet = new PublicKey(Buffer.alloc(32, 1));
  const y = new PublicKey(Buffer.alloc(32, 2));
  const programId = new PublicKey(Buffer.alloc(32, 3));
  const mintX = NATIVE_MINT.toBase58();
  const mintY = y.toBase58();
  const pool = { approvedByMeteora: true, address: 'pool',
    tokenX: { address: mintX, decimals: 9 }, tokenY: { address: mintY, decimals: 6, symbol: 'USDC' },
  } as MeteoraPoolDetail;
  const preview: MeteoraAddLiquidityPreview = {
    walletAddress: wallet.toBase58(), poolAddress: pool.address, positionAddress: 'position',
    lowerBinId: -2, upperBinId: 2, strategy: 'spot', tokenXAtomic: '1234', tokenYAtomic: '0', transactionCount: 1,
  };
  const ata = getAssociatedTokenAddressSync(NATIVE_MINT, wallet);
  const tx = new Transaction({ feePayer: wallet, recentBlockhash: y.toBase58() }).add(
    createAssociatedTokenAccountIdempotentInstruction(wallet, ata, wallet, NATIVE_MINT),
    createAssociatedTokenAccountIdempotentInstruction(wallet, getAssociatedTokenAddressSync(y, wallet), wallet, y),
    new TransactionInstruction({ programId, keys: [] }),
    createCloseAccountInstruction(ata, wallet, wallet),
  );
  const data = { owner: wallet, lowerBinId: -2, upperBinId: 2 };
  const sdk = {
    programId: programId.toBase58(),
    readManagePosition: async () => ({ data, activeBinId: 0, mintX, mintY, mintDecimals: { [mintX]: 9, [mintY]: 6 },
      buildAddLiquidity: async () => ({
        action: 'add_liquidity', poolAddress: pool.address, resourceAddress: 'position',
        transactions: [tx], additionalSigners: [],
      }),
    }),
  } as unknown as Parameters<typeof quoteAdd>[0];
  const costs = { fee: 5000, available: 10_000 };
  const connection = {
    getFeeForMessage: async () => ({ value: costs.fee }),
    getMinimumBalanceForRentExemption: async () => 100,
    getMultipleAccountsInfo: async () => [{ lamports: costs.available }, null, null],
  } as unknown as Connection;
  return { quote: () => quoteAdd(sdk, connection, pool, preview), preview, costs, data, sdk, connection };
}

test('funding reads start while the verified SDK deposit is still building', async () => {
  const { sdk, connection, quote } = setup();
  const read = sdk.readManagePosition;
  let fundingStarted = false;
  const accounts = connection.getMultipleAccountsInfo;
  connection.getMultipleAccountsInfo = (...args) => {
    fundingStarted = true;
    return accounts(...args);
  };
  sdk.readManagePosition = async (...args) => {
    const snapshot = await read(...args);
    const build = snapshot.buildAddLiquidity;
    snapshot.buildAddLiquidity = async input => {
      await Promise.resolve();
      assert.equal(fundingStarted, true);
      return build(input);
    };
    return snapshot;
  };
  await quote();
});

test('single-sided add prices the actual message and separates persistent and temporary rent', async () => {
  const { quote, preview, costs } = setup();
  const { estimate } = await quote();
  assert.equal(estimate.networkLamports, '5000');
  assert.equal(estimate.temporaryRentLamports, '100');
  assert.equal(estimate.rentRequiredLamports, '100');
  assert.equal(estimate.tokenDeltas[NATIVE_MINT.toBase58()], '-1234');
  preview.estimate = estimate;
  await quote();
  costs.fee++;
  await assert.rejects(quote(), /changed/);
});

test('add blocks missing token funds, insufficient SOL, changed ranges and expired costs', async () => {
  const { quote, preview, costs, data } = setup();
  preview.tokenYAtomic = '1';
  await assert.rejects(quote(), /USDC/);
  preview.tokenYAtomic = '0';
  costs.available = 6433;
  await assert.rejects(quote(), /Insufficient SOL/);
  costs.available++;
  preview.estimate = { ...(await quote()).estimate, asOf: new Date(Date.now() - 31_000).toISOString() };
  await assert.rejects(quote(), /expired/);
  data.upperBinId++;
  await assert.rejects(quote(), /range/);
});

test('a price crossing during review blocks a wrong-side Add before building', async () => {
  const { sdk, quote } = setup();
  const read = sdk.readManagePosition;
  sdk.readManagePosition = async (...args) => ({
    ...await read(...args), activeBinId: 3,
    buildAddLiquidity: async () => { throw new Error('Unexpected build'); },
  });
  await assert.rejects(quote(), /only USDC/);
});
