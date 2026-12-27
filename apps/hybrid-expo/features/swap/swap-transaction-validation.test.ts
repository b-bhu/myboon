import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import {
  SWAP_VALIDATION_REFUSAL_CODES as CODES,
  finalizeWalletSignedSwapTransaction,
  simulateAndVerifySwap,
  simulateValidatedSwap,
  validateSwapTransactionForSigning,
  verifySwapSimulation,
} from './swap-transaction-validation';

const wallet = Keypair.generate();
const other = Keypair.generate();
const inputMint = Keypair.generate().publicKey.toBase58();
const outputMint = Keypair.generate().publicKey.toBase58();
const SOL = 'So11111111111111111111111111111111111111112';
const walletKey = wallet.publicKey.toBase58();

// Any program id will do: the app no longer looks at which router a route uses.
const routerProgram = Keypair.generate().publicKey;
const routerInstruction = (data = [1, 2, 3]) =>
  new TransactionInstruction({ programId: routerProgram, keys: [], data: Buffer.from(data) });

function tx(instructions: TransactionInstruction[], payer = wallet, tables: AddressLookupTableAccount[] = []) {
  return new VersionedTransaction(
    new TransactionMessage({
      payerKey: payer.publicKey,
      recentBlockhash: Keypair.generate().publicKey.toBase58(),
      instructions,
    }).compileToV0Message(tables),
  );
}
const encoded = (transaction: VersionedTransaction) => Buffer.from(transaction.serialize()).toString('base64');
const validate = (transaction: VersionedTransaction) =>
  validateSwapTransactionForSigning({ transactionBase64: encoded(transaction), walletAddress: wallet.publicKey });
const refusedWith = (code: string) => (error: unknown) =>
  error instanceof Error && (error as { code?: string }).code === code;

// ---- Before the wallet prompt ----

test('accepts a v0 transaction with any router program, paid and signed for by the wallet', async () => {
  const unknownRouter = tx([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), routerInstruction()]);
  const { transaction } = await validate(unknownRouter);
  assert.equal(transaction.message.version, 0);
});

test('accepts a legacy transaction paid by the wallet', async () => {
  const legacy = new Transaction({ feePayer: wallet.publicKey, recentBlockhash: Keypair.generate().publicKey.toBase58() });
  legacy.add(routerInstruction());
  const bytes = legacy.serialize({ requireAllSignatures: false, verifySignatures: false });
  const { transaction } = await validateSwapTransactionForSigning({
    transactionBase64: Buffer.from(bytes).toString('base64'),
    walletAddress: wallet.publicKey,
  });
  assert.equal(transaction.message.version, 'legacy');
});

test('refuses bytes that are not a transaction', async () => {
  await assert.rejects(
    validateSwapTransactionForSigning({ transactionBase64: 'not base64!', walletAddress: wallet.publicKey }),
    refusedWith(CODES.MALFORMED_TRANSACTION),
  );
  await assert.rejects(
    validateSwapTransactionForSigning({ transactionBase64: Buffer.from([1, 2, 3]).toString('base64'), walletAddress: wallet.publicKey }),
    refusedWith(CODES.MALFORMED_TRANSACTION),
  );
});

test('refuses a fee payer that is not the wallet', async () => {
  await assert.rejects(validate(tx([routerInstruction()], other)), refusedWith(CODES.WRONG_FEE_PAYER));
});

test('refuses a second required signer', async () => {
  const withCosigner = tx([
    new TransactionInstruction({
      programId: routerProgram,
      keys: [{ pubkey: other.publicKey, isSigner: true, isWritable: false }],
      data: Buffer.alloc(0),
    }),
  ]);
  await assert.rejects(validate(withCosigner), refusedWith(CODES.UNEXPECTED_REQUIRED_SIGNER));
});

// ---- Simulation ----

const reviewed = (over: Record<string, string> = {}) => ({
  inputMint,
  outputMint,
  inputAmountAtomic: '100',
  maximumInputAmountAtomic: '100',
  maximumNetworkCostLamports: '1000',
  minimumOutAmountAtomic: '90',
  ...over,
});
const tokenRow = (accountIndex: number, mint: string, amount: string, owner = walletKey) => ({ accountIndex, mint, owner, amount });
const run = (value: Parameters<typeof verifySwapSimulation>[0]['value'], over: Record<string, string> = {}) =>
  verifySwapSimulation({ value }, { activeWallet: wallet.publicKey, reviewed: reviewed(over) });

test('a failed simulation is refused and carries the chain error for the log', () => {
  const result = run({ err: { InstructionError: [0, { Custom: 6001 }] } });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, CODES.SIMULATION_FAILED);
    assert.deepEqual(result.details?.err, { InstructionError: [0, { Custom: 6001 }] });
  }
});

test('a simulation without balance data is refused, not skipped', () => {
  const result = run({ err: null });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, CODES.SIMULATION_DATA_UNAVAILABLE);
});

test('an RPC error while simulating is "unavailable", never a pass', async () => {
  const result = await simulateAndVerifySwap(
    tx([routerInstruction()]),
    { simulateTransaction: async () => { throw new Error('RPC unavailable'); } },
    { activeWallet: wallet.publicKey, reviewed: reviewed() },
  );
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, CODES.SIMULATION_DATA_UNAVAILABLE);
  await assert.rejects(
    simulateValidatedSwap({
      transaction: tx([routerInstruction()]),
      connection: { simulateTransaction: async () => { throw new Error('RPC unavailable'); } },
      walletAddress: wallet.publicKey,
      inputMint,
      outputMint,
      inputAmountAtomic: '100',
      maximumInputAmountAtomic: '100',
      maximumNetworkCostLamports: '1000',
      minimumOutAmountAtomic: '90',
    }),
    refusedWith(CODES.SIMULATION_DATA_UNAVAILABLE),
  );
});

test('simulation runs with signature checks off because the order is not signed yet', async () => {
  let config: unknown;
  await simulateAndVerifySwap(
    tx([routerInstruction()]),
    { simulateTransaction: async (_tx, given) => { config = given; return { value: { err: 1 } }; } },
    { activeWallet: wallet.publicKey, reviewed: reviewed() },
  );
  assert.deepEqual(config, { sigVerify: false });
});

test('token to token: input down by the amount, output up by at least the minimum', () => {
  const ok = run({
    err: null,
    preBalances: [1_000_000],
    postBalances: [999_000],
    // The RPC shape: the atomic string lives under uiTokenAmount.amount.
    preTokenBalances: [
      { accountIndex: 1, mint: inputMint, owner: walletKey, uiTokenAmount: { amount: '100' } },
      { accountIndex: 2, mint: outputMint, owner: walletKey, uiTokenAmount: { amount: '10' } },
    ],
    postTokenBalances: [
      { accountIndex: 1, mint: inputMint, owner: walletKey, uiTokenAmount: { amount: '0' } },
      { accountIndex: 2, mint: outputMint, owner: walletKey, uiTokenAmount: { amount: '110' } },
    ],
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.outputAmountAtomic, '100');
    assert.equal(ok.balanceChanges.nativeLamports.delta, '-1000');
  }
});

test('output below the minimum received is refused', () => {
  const result = run({
    err: null,
    preBalances: [1000],
    postBalances: [900],
    preTokenBalances: [tokenRow(0, inputMint, '100'), tokenRow(1, outputMint, '10')],
    postTokenBalances: [tokenRow(0, inputMint, '0'), tokenRow(1, outputMint, '50')],
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, CODES.SIMULATED_OUTPUT_BELOW_MINIMUM);
});

test('the input token may go down by less than the amount but not by more', () => {
  const spend = (after: string) => run({
    err: null,
    preBalances: [500],
    postBalances: [500],
    preTokenBalances: [tokenRow(1, inputMint, '200'), tokenRow(2, outputMint, '0')],
    postTokenBalances: [tokenRow(1, inputMint, after), tokenRow(2, outputMint, '95')],
  });
  assert.equal(spend('150').ok, true); // spent 50 of 100
  assert.equal(spend('100').ok, true); // spent exactly 100
  assert.equal(spend('99').ok, false); // spent 101
  const over = spend('0'); // spent 200
  assert.equal(over.ok, false);
  if (!over.ok) assert.equal(over.code, CODES.SIMULATED_INPUT_OUTSIDE_BOUNDS);
});

test('SOL in: the spend may include the disclosed network cost, no more', () => {
  const swap = (postNative: number) => run({
    err: null,
    preBalances: [10_000],
    postBalances: [postNative],
    preTokenBalances: [tokenRow(1, outputMint, '0')],
    postTokenBalances: [tokenRow(1, outputMint, '95')],
  }, { inputMint: SOL, maximumInputAmountAtomic: '100', maximumNetworkCostLamports: '30' });
  assert.equal(swap(9_870).ok, true); // 130 = 100 + 30
  assert.equal(swap(9_869).ok, false); // spent 131
  const over = swap(9_860); // 140
  assert.equal(over.ok, false);
  if (!over.ok) assert.equal(over.code, CODES.SIMULATED_INPUT_OUTSIDE_BOUNDS);
});

test('SOL out: the minimum is checked against the wallet balance plus the network cost', () => {
  const swap = (postNative: number) => run({
    err: null,
    preBalances: [500],
    postBalances: [postNative],
    preTokenBalances: [tokenRow(1, inputMint, '100')],
    postTokenBalances: [tokenRow(1, inputMint, '0')],
  }, { outputMint: SOL, maximumNetworkCostLamports: '20' });
  assert.equal(swap(580).ok, true); // +80 + 20 >= 90
  assert.equal(swap(570).ok, true); // +70 + 20 = 90
  assert.equal(swap(569).ok, false); // +69 + 20 = 89
  const low = swap(560); // +60 + 20 < 90
  assert.equal(low.ok, false);
  if (!low.ok) assert.equal(low.code, CODES.SIMULATED_OUTPUT_BELOW_MINIMUM);
});

test('token in: SOL may leave the wallet only up to the disclosed network cost', () => {
  const spend = (postNative: number) => run({
    err: null,
    preBalances: [20_000_000_000],
    postBalances: [postNative],
    preTokenBalances: [tokenRow(1, inputMint, '100'), tokenRow(2, outputMint, '0')],
    postTokenBalances: [tokenRow(1, inputMint, '0'), tokenRow(2, outputMint, '100')],
  }, { maximumNetworkCostLamports: '5000' });
  assert.equal(spend(19_999_995_000).ok, true);
  assert.equal(spend(19_999_994_999).ok, false);
  const result = spend(10_000_000_000);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, CODES.SIMULATED_NETWORK_COST_OUTSIDE_BOUNDS);
});

test('no other token balance of the wallet may go down; other owners are ignored', () => {
  const otherMint = Keypair.generate().publicKey.toBase58();
  const simulate = (otherAfter: string) => run({
    err: null,
    preBalances: [1_000],
    postBalances: [999],
    preTokenBalances: [
      tokenRow(1, inputMint, '100'),
      tokenRow(2, outputMint, '10'),
      tokenRow(3, otherMint, '1'),
      tokenRow(4, otherMint, '5000', other.publicKey.toBase58()),
    ],
    postTokenBalances: [
      tokenRow(1, inputMint, '0'),
      tokenRow(2, outputMint, '100'),
      tokenRow(3, otherMint, otherAfter),
      tokenRow(4, otherMint, '0', other.publicKey.toBase58()),
    ],
  });
  assert.equal(simulate('1').ok, true);
  assert.equal(simulate('2').ok, true); // going up is fine
  const loss = simulate('0');
  assert.equal(loss.ok, false);
  if (!loss.ok) assert.equal(loss.code, CODES.UNEXPECTED_WALLET_BALANCE_DECREASE);
});

// ---- The transaction the wallet hands back ----

const lookupConnection = (tables: AddressLookupTableAccount[] = []) => ({
  getAddressLookupTable: async (address: PublicKey) => ({
    value: tables.find((table) => table.key.equals(address)) ?? null,
  }),
});
const finalize = (reviewedTx: VersionedTransaction, signed: VersionedTransaction, connection = lookupConnection()) =>
  finalizeWalletSignedSwapTransaction({
    reviewedTransactionBase64: encoded(reviewedTx),
    signedTransaction: signed,
    walletAddress: wallet.publicKey,
    connection,
  });
const swapInstruction = () =>
  new TransactionInstruction({
    programId: routerProgram,
    keys: [
      { pubkey: Keypair.generate().publicKey, isSigner: false, isWritable: true },
      { pubkey: wallet.publicKey, isSigner: true, isWritable: false },
    ],
    data: Buffer.from([9, 9]),
  });

test('the wallet signing exactly what we reviewed is accepted unchanged', async () => {
  const instruction = swapInstruction();
  const reviewedTx = tx([instruction]);
  const signed = VersionedTransaction.deserialize(reviewedTx.serialize());
  signed.sign([wallet]);
  assert.equal(await finalize(reviewedTx, signed), signed);
});

test('an adapter that rebuilds the same message is accepted', async () => {
  const reviewedTx = tx([swapInstruction()]);
  const signed = new VersionedTransaction(VersionedTransaction.deserialize(reviewedTx.serialize()).message);
  signed.sign([wallet]);
  assert.equal(await finalize(reviewedTx, signed), signed);
});

test('a wallet that appends a guard instruction and changes the compute budget is accepted', async () => {
  const instruction = swapInstruction();
  const reviewedTx = tx([ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }), instruction]);
  const guard = new TransactionInstruction({
    programId: Keypair.generate().publicKey,
    keys: [{ pubkey: wallet.publicKey, isSigner: false, isWritable: false }],
    data: Buffer.from([7]),
  });
  const walletTx = tx([
    ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 5_000 }),
    guard,
    instruction,
    guard,
  ]);
  walletTx.sign([wallet]);
  assert.equal(await finalize(reviewedTx, walletTx), walletTx);
});

test('instructions the wallet resolved through a lookup table still match', async () => {
  const account = Keypair.generate().publicKey;
  const table = new AddressLookupTableAccount({
    key: Keypair.generate().publicKey,
    state: {
      deactivationSlot: BigInt('18446744073709551615'),
      lastExtendedSlot: 0,
      lastExtendedSlotStartIndex: 0,
      authority: undefined,
      addresses: [account],
    },
  });
  const instruction = new TransactionInstruction({
    programId: routerProgram,
    keys: [{ pubkey: account, isSigner: false, isWritable: true }],
    data: Buffer.from([4]),
  });
  const reviewedTx = tx([instruction], wallet, [table]);
  const walletTx = tx([instruction]); // same instruction, account now a static key
  walletTx.sign([wallet]);
  assert.equal(await finalize(reviewedTx, walletTx, lookupConnection([table])), walletTx);
  await assert.rejects(finalize(reviewedTx, walletTx, lookupConnection([])), refusedWith(CODES.UNRESOLVED_ADDRESS_LOOKUP_TABLE));
});

test('a signed transaction that drops or reorders the reviewed instructions is refused', async () => {
  const first = swapInstruction();
  const second = routerInstruction([5]);
  const reviewedTx = tx([first, second]);
  const dropped = tx([first]);
  dropped.sign([wallet]);
  await assert.rejects(finalize(reviewedTx, dropped), refusedWith(CODES.SIGNED_TRANSACTION_MISMATCH));
  const reordered = tx([second, first]);
  reordered.sign([wallet]);
  await assert.rejects(finalize(reviewedTx, reordered), refusedWith(CODES.SIGNED_TRANSACTION_MISMATCH));
  const changedData = tx([first, routerInstruction([6])]);
  changedData.sign([wallet]);
  await assert.rejects(finalize(reviewedTx, changedData), refusedWith(CODES.SIGNED_TRANSACTION_MISMATCH));
});

test('a signed transaction with another fee payer or a missing signature is refused', async () => {
  const instruction = swapInstruction();
  const reviewedTx = tx([instruction]);
  const wrongPayer = tx([instruction], other);
  wrongPayer.sign([other]);
  // Signed by the other key, so the wallet signature check fails first.
  await assert.rejects(finalize(reviewedTx, wrongPayer), refusedWith(CODES.MALFORMED_TRANSACTION));
  const unsigned = tx([instruction]);
  await assert.rejects(finalize(reviewedTx, unsigned), refusedWith(CODES.MALFORMED_TRANSACTION));
});
