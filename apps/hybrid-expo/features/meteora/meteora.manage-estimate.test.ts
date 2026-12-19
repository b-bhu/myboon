import assert from 'node:assert/strict';
import test from 'node:test';
import { PublicKey, Transaction, TransactionInstruction, type Connection } from '@solana/web3.js';
import { NATIVE_MINT, createCloseAccountInstruction, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { quoteManage, type ManageIntent } from './meteora.manage-estimate';
import { meteoraPositionActionsAdapter as web } from './meteora.position-actions.web';

const key = (id: number) => new PublicKey(Buffer.alloc(32, id));
const wallet = key(1);
const pool = key(2);
const position = key(3);
const x = key(4);
const y = key(5);
const reward = key(6);
const programId = key(7);
const mintX = x.toBase58();
const mintY = y.toBase58();
const rewardMint = reward.toBase58();
const names = ['claimFee2', 'claimReward2', 'removeLiquidityByRange2', 'closePositionIfEmpty', 'closePosition2'];
const intent: ManageIntent = {
  wallet: wallet.toBase58(), poolAddress: pool.toBase58(), positionAddress: position.toBase58(),
  action: 'claim', removeBps: 0, claimAndClose: false,
};

function fixture(action: ManageIntent['action'] = 'claim') {
  const removeBps = action === 'claim' ? 0 : action === 'close_position' ? 10000 : 5000;
  const request = { ...intent, removeBps, action, claimAndClose: action === 'close_position' };
  const data = {
    owner: wallet, feeOwner: PublicKey.default, lowerBinId: 1, upperBinId: 2,
    feeX: '9007199254740993', feeY: '5', rewardOne: '7', rewardTwo: '0',
    positionBinData: [
      { binId: 1, binLiquidity: '10', positionLiquidity: '3', binXAmount: '1000000000', binYAmount: '0' },
      { binId: 2, binLiquidity: '10', positionLiquidity: '5', binXAmount: '0', binYAmount: '1000000' },
    ],
  };
  const snapshot = {
    mintDecimals: { [mintX]: 9, [mintY]: 6, [rewardMint]: 8 },
    mintX, mintY, data, lamports: 1234, rewardMints: [rewardMint, null],
    instructionLayout: names.map((name, i) => ({
      name, discriminator: Array(8).fill(i + 1),
      accounts: ['sender', 'position', 'lbPair', 'rentReceiver', 'rewardMint'],
    })),
  };
  function op(index: number) {
    const bytes = Buffer.alloc(18, index + 1);
    bytes.writeInt32LE(1, 8);
    bytes.writeInt32LE(2, 12);
    bytes.writeUInt16LE(removeBps, 16);
    return new TransactionInstruction({
      programId, data: bytes,
      keys: [wallet, position, pool, wallet, reward].map((pubkey, i) => ({
        pubkey, isSigner: i === 0, isWritable: true,
      })),
    });
  }
  const calls = { signatures: 0, fees: 0, cost: 5000 as number | null };
  const tx = (...ixs: TransactionInstruction[]) => {
    const message = new Transaction({ recentBlockhash: key(8).toBase58(), feePayer: wallet }).add(...ixs);
    message.sign = () => { calls.signatures++; };
    return message;
  };
  const ata = createAssociatedTokenAccountIdempotentInstruction(wallet, getAssociatedTokenAddressSync(x, wallet), wallet, x);
  const transactions = action === 'claim' ? [tx(ata, op(0)), tx(op(1))]
    : action === 'close_position' ? [tx(op(2), op(0), op(1), op(3))] : [tx(op(2))];
  const build = async () => ({
    transactions, action, poolAddress: intent.poolAddress, resourceAddress: intent.positionAddress, additionalSigners: [],
  });
  const sdk = {
    programId: programId.toBase58(),
    readManagePosition: async () => ({
      activeBinId: 0,
      ...snapshot, buildClaim: build,
      buildClosePosition: async () => ({ ...await build(), transactions: [tx(op(4))] }),
    }),
    buildRemoveLiquidity: build,
  } as unknown as Parameters<typeof quoteManage>[0];
  const connection = {
    getFeeForMessage: async (message: { instructions: unknown[] }) => {
      assert.ok(message.instructions.length);
      calls.fees++;
      return { value: calls.cost };
    },
    getMultipleAccountsInfo: async () => [null],
    getMinimumBalanceForRentExemption: async () => 123,
    sendTransaction: () => { throw new Error('Unexpected send'); },
  } as unknown as Connection;
  return {
    calls, data, transactions, snapshot, connection, sdk, request,
    quote: (review?: Parameters<typeof quoteManage>[3]) => quoteManage(sdk, connection, request, review),
  };
}

test('Close can overlap the unsigned build with the position read but revalidates the range and rebuilds for signing', async () => {
  const { sdk, request, data, connection } = fixture('close_position');
  const read = sdk.readManagePosition;
  const build = sdk.buildRemoveLiquidity;
  const events: string[] = [];
  sdk.readManagePosition = async (...args) => {
    const value = await read(...args);
    events.push('verified');
    return value;
  };
  sdk.buildRemoveLiquidity = input => {
    events.push('build');
    return build(input);
  };
  const { estimate } = await quoteManage(sdk, connection, request, undefined, data);
  await quoteManage(sdk, connection, request, estimate);
  assert.deepEqual(events, ['build', 'verified', 'verified', 'build']);
  await assert.rejects(quoteManage(sdk, connection, request, undefined, { ...data, lowerBinId: 0 }), /range changed/);
});

test('claim preserves principal, prices both messages and separates reward, fee and account rent', async () => {
  const f = fixture();
  const { estimate } = await f.quote();
  assert.deepEqual(estimate.remaining, { [mintX]: '300000000', [mintY]: '500000' });
  assert.deepEqual(estimate.principal, { [mintX]: '0', [mintY]: '0' });
  assert.deepEqual(estimate.tokenDeltas, { [mintX]: '9007199254740993', [mintY]: '5', [rewardMint]: '7' });
  assert.deepEqual(estimate.mintDecimals, { [mintX]: 9, [mintY]: 6, [rewardMint]: 8 });
  assert.equal(estimate.networkLamports, '10000');
  assert.equal(estimate.transactionCount, 2);
  assert.equal(estimate.rentRequiredLamports, '123');
  assert.equal(estimate.rentReturnedLamports, '0');
  assert.equal(estimate.totalUsd, null);
  assert.equal(f.calls.signatures, 0);
  assert.equal(f.calls.fees, 2);
  await f.quote(estimate);
  await f.quote({ ...estimate, remaining: { ...estimate.remaining, [mintX]: '1' } });
});

test('partial withdrawal floors shares inside each bin and leaves accrued fees alone', async () => {
  const { estimate } = await fixture('remove_liquidity').quote();
  assert.deepEqual(estimate.principal, { [mintX]: '100000000', [mintY]: '200000' });
  assert.deepEqual(estimate.remaining, { [mintX]: '200000000', [mintY]: '300000' });
  assert.deepEqual(estimate.tokenDeltas, estimate.principal);
  assert.equal(estimate.rentReturnedLamports, '0');
});

test('close counts position rent once outside token credits', async () => {
  const { estimate } = await fixture('close_position').quote();
  assert.deepEqual(estimate.remaining, { [mintX]: '0', [mintY]: '0' });
  assert.equal(estimate.tokenDeltas[mintX], '9007199554740993');
  assert.equal(estimate.fees[mintY], '5');
  assert.equal(estimate.rewards[rewardMint], '7');
  assert.equal(estimate.rentReturnedLamports, '1234');
});

test('an already empty position returns rent using closePosition2 without a withdrawal', async () => {
  const f = fixture('close_position');
  f.data.positionBinData.forEach(bin => { bin.positionLiquidity = '0'; });
  f.data.feeX = f.data.feeY = f.data.rewardOne = '0';
  const { estimate, bundle } = await f.quote();
  assert.equal(bundle.transactions[0]!.instructions.length, 1);
  assert.equal(bundle.transactions[0]!.instructions[0]!.data[0], 5);
  assert.deepEqual(estimate.tokenDeltas, { [mintX]: '0', [mintY]: '0', [rewardMint]: '0' });
  assert.equal(estimate.rentReturnedLamports, '1234');
});

test('temporary wrapped SOL rent cancels on a SOL/USDC close', async () => {
  const f = fixture('close_position');
  f.snapshot.mintX = NATIVE_MINT.toBase58();
  const ata = getAssociatedTokenAddressSync(NATIVE_MINT, wallet);
  const tx = f.transactions[0]!;
  tx.instructions.unshift(createAssociatedTokenAccountIdempotentInstruction(wallet, ata, wallet, NATIVE_MINT));
  tx.add(createCloseAccountInstruction(ata, wallet, wallet));
  const { estimate } = await f.quote();
  assert.equal(estimate.rentRequiredLamports, '0');
  assert.equal(estimate.temporaryRentLamports, '123');
  assert.equal(estimate.rentReturnedLamports, '1234');
  assert.equal(estimate.principal[NATIVE_MINT.toBase58()], '300000000');
});

test('changes, expiry, unavailable amounts, ownership, cost and unknown instructions fail closed', async () => {
  const f = fixture();
  const { estimate } = await f.quote();
  await assert.rejects(f.quote({ ...estimate, asOf: new Date(0).toISOString() }), /expired/);
  const partial = fixture('remove_liquidity');
  partial.transactions[0]!.instructions[0]!.data.writeInt32LE(1, 12);
  await assert.rejects(partial.quote(), /verify/);
  f.data.feeY = '4';
  await assert.rejects(f.quote(estimate), /changed/);
  f.data.owner = key(9);
  await assert.rejects(f.quote(), /own/);
  f.data.owner = wallet;
  f.data.feeY = '';
  await assert.rejects(f.quote(), /unavailable/);
  f.data.feeY = '7';
  f.calls.cost = null;
  await assert.rejects(f.quote(), /cost/);
  f.calls.cost = 5000;
  f.transactions[1]!.instructions[0]!.data.fill(255);
  await assert.rejects(f.quote(), /verify/);
  assert.equal(f.calls.signatures, 0);
  await assert.rejects(web.executeClaim({} as never, {} as never), /mobile app/);
});

test('close accepts accrued fees and rewards but rejects lower proceeds, changed principal or higher costs', async () => {
  const f = fixture('close_position');
  const { estimate } = await f.quote();
  f.data.feeX = '9007199254740994';
  f.data.rewardOne = '8';
  await f.quote(estimate);
  f.data.rewardOne = '6';
  await assert.rejects(f.quote(estimate), /changed/);
  f.data.rewardOne = '8';
  f.data.positionBinData[0]!.binXAmount = '999999999';
  await assert.rejects(f.quote(estimate), /changed/);
  f.data.positionBinData[0]!.binXAmount = '1000000000';
  f.calls.cost = 5001;
  await assert.rejects(f.quote(estimate), /changed/);
});

test('quote starts its review window after concurrent message and account reads', async t => {
  const f = fixture();
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
  t.mock.method(f.connection, 'getMultipleAccountsInfo', async () => {
    assert.equal(f.calls.fees, 2);
    t.mock.timers.tick(10_000);
    return [null];
  });
  const { estimate } = await f.quote();
  assert.equal(Date.parse(estimate.asOf), 11_000);
  f.calls.fees = 0;
  t.mock.timers.tick(20_000);
  await assert.rejects(f.quote(estimate), /expired/);
});
