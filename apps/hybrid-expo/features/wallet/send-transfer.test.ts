import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  decodeTransferCheckedInstruction,
} from '@solana/spl-token';
import { Keypair, SendTransactionError, type Connection, type Transaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { SEND_USDC_DECIMALS } from './send-panel.state';
import {
  checkSavedSend,
  checkUnresolvedSend,
  planSendUsdc,
  sendUsdcOnSolana,
  usdcAssociatedTokenAddress,
  type UsdcTransferInput,
} from './send-transfer';

// Issue #824: one Solana USDC transfer built, signed, sent and confirmed,
// with the signer and the connection mocked — no real funds move here.
//
// The module keeps unresolved sends keyed on (sender, recipient, amount), so
// every test below uses its own amount: a cross-test leak would otherwise
// make a later call consult the chain about the previous test's send.

const SENDER = Keypair.generate().publicKey.toBase58();
const RECIPIENT = Keypair.generate().publicKey.toBase58();
const BALANCE = '1000000';

const RENT_LAMPORTS = 2_040_000;
// The blockhash is valid through block 333 (#1122).
const BLOCKHASH = { blockhash: 'BH-MOCK', lastValidBlockHeight: 333 };
const WIRE = new Uint8Array([3, 7, 11]);
// The fake transaction's first signature; the send's signature is its base58.
const SIG_BYTES = new Uint8Array(64).fill(7);
const SIG_TEXT = bs58.encode(SIG_BYTES);

type SignatureStatusMock = {
  err: unknown;
  confirmationStatus: 'processed' | 'confirmed' | 'finalized' | null;
} | null;

interface WireHandlers {
  recipientAccount: (address: unknown) => unknown;
  rent: (bytes: number) => number;
  blockhash: () => { blockhash: string; lastValidBlockHeight: number };
  blockHeight: () => number;
  signatureStatuses: (signatures: string[]) => SignatureStatusMock[];
  send: (wire: Uint8Array) => string;
  confirm: (strategy: unknown, commitment: string | undefined) => { value: { err: unknown } };
}

interface WireCalls {
  accountInfo: number;
  rent: number;
  blockhash: number;
  signatures: number;
  send: number;
  confirm: number;
}

function fakeWire(overrides: Partial<WireHandlers> = {}): {
  connection: Connection;
  calls: WireCalls;
  handlers: WireHandlers;
} {
  const handlers: WireHandlers = {
    recipientAccount: () => ({}), // the recipient USDC token account exists
    rent: () => RENT_LAMPORTS,
    blockhash: () => BLOCKHASH,
    blockHeight: () => 100, // well inside the blockhash's validity
    signatureStatuses: () => [{ err: null, confirmationStatus: 'confirmed' }],
    send: () => 'sig-1',
    confirm: () => ({ value: { err: null } }),
    ...overrides,
  };
  // Handlers are mutated between phases by some tests; the fake closes over
  // the object the caller keeps, so late edits always take effect.
  const calls: WireCalls = { accountInfo: 0, rent: 0, blockhash: 0, signatures: 0, send: 0, confirm: 0 };
  const connection = {
    getAccountInfo: async (address: unknown) => {
      calls.accountInfo += 1;
      return handlers.recipientAccount(address);
    },
    getMinimumBalanceForRentExemption: async (bytes: number) => {
      calls.rent += 1;
      return handlers.rent(bytes);
    },
    getLatestBlockhash: async () => {
      calls.blockhash += 1;
      return handlers.blockhash();
    },
    getBlockHeight: async () => handlers.blockHeight(),
    getSignatureStatuses: async (signatures: string[]) => {
      calls.signatures += 1;
      return { value: handlers.signatureStatuses(signatures) };
    },
    sendRawTransaction: async (wire: Uint8Array) => {
      calls.send += 1;
      return handlers.send(wire);
    },
    confirmTransaction: async (strategy: unknown, commitment?: string) => {
      calls.confirm += 1;
      return handlers.confirm(strategy, commitment);
    },
  } as unknown as Connection;
  return { connection, calls, handlers };
}

const signingHarness = (mode: 'sign' | 'reject' | 'unserializable' | 'no-signature' = 'sign') => {
  const unsigned: Transaction[] = [];
  const signTransaction = async (transaction: Transaction): Promise<Transaction> => {
    unsigned.push(transaction);
    if (mode === 'reject') throw new Error('user rejected the signature');
    if (mode === 'unserializable') return {} as unknown as Transaction; // no serialize, no signature
    // 'no-signature': serializes fine but exposes no `.signature` (Move's test harness does this).
    if (mode === 'no-signature') return { serialize: () => WIRE } as unknown as Transaction;
    return { serialize: () => WIRE, signature: SIG_BYTES } as unknown as Transaction;
  };
  return { signTransaction, unsigned };
};

const baseInput = (amountAtomic: string, connection: Connection): UsdcTransferInput => ({
  fromAddress: SENDER,
  toAddress: RECIPIENT,
  amountAtomic,
  balanceAtomic: BALANCE,
  connection,
});

// A signed-only failure list shape helper: narrows the union for assertions.
const asFailed = (result: { status: string } & Record<string, unknown>) => result as {
  status: 'failed';
  step: string;
  message: string;
  signature?: string;
};

test('confirmed: exactly one transaction is signed and sent', async () => {
  const { connection, calls, handlers } = fakeWire();
  const sentWires: Uint8Array[] = [];
  const confirmStrategies: { blockhash: string; lastValidBlockHeight: number; signature: string }[] = [];
  handlers.send = (wire) => {
    sentWires.push(wire);
    return 'sig-1';
  };
  handlers.confirm = (strategy) => {
    confirmStrategies.push(strategy as (typeof confirmStrategies)[number]);
    return { value: { err: null } };
  };
  const { signTransaction, unsigned } = signingHarness();

  const result = await sendUsdcOnSolana({ ...baseInput('250000', connection), signTransaction });

  assert.deepEqual(result, { status: 'confirmed', signature: 'sig-1' });
  assert.deepEqual(Array.from(sentWires[0]), Array.from(WIRE));
  assert.deepEqual(confirmStrategies[0], { ...BLOCKHASH, signature: 'sig-1' });

  assert.equal(unsigned.length, 1); // signed exactly once
  assert.equal(calls.send, 1); // sent exactly once
  assert.equal(calls.accountInfo, 1); // recipient checked once
  assert.equal(calls.rent, 0); // no rent when the account already exists
  const transaction = unsigned[0];
  assert.ok(transaction.feePayer?.toBase58() === SENDER);
  assert.equal(transaction.recentBlockhash, BLOCKHASH.blockhash);
  assert.equal(transaction.instructions.length, 1, 'transfer only when the recipient account exists');
  const decoded = decodeTransferCheckedInstruction(transaction.instructions[0]);
  assert.equal(decoded.programId.toBase58(), TOKEN_PROGRAM_ID.toBase58());
  assert.equal(decoded.data.amount, 250000n);
  assert.equal(decoded.data.decimals, SEND_USDC_DECIMALS);
  assert.ok(decoded.keys.source.pubkey.equals(usdcAssociatedTokenAddress(SENDER)));
  assert.ok(decoded.keys.destination.pubkey.equals(usdcAssociatedTokenAddress(RECIPIENT)));
  assert.ok(decoded.keys.owner.pubkey.toBase58() === SENDER);
});

test('no recipient token account: create instruction in the same transaction, sender pays', async () => {
  const checkedAddresses: unknown[] = [];
  const rentSizes: number[] = [];
  const { connection, calls } = fakeWire({
    recipientAccount: (address) => {
      checkedAddresses.push(address);
      return null; // the recipient has no USDC token account yet
    },
    rent: (bytes) => {
      rentSizes.push(bytes);
      return RENT_LAMPORTS;
    },
  });
  const { signTransaction, unsigned } = signingHarness();
  const transferInput = baseInput('260000', connection);

  const plan = await planSendUsdc({ ...transferInput, fromAddress: SENDER });
  assert.deepEqual(plan, { needsRecipientAccount: true, rentLamports: RENT_LAMPORTS });
  assert.equal(calls.rent, 1);
  assert.deepEqual(rentSizes, [165], 'rent quoted for a 165-byte token account');

  const result = await sendUsdcOnSolana({ ...transferInput, signTransaction });
  assert.equal(result.status, 'confirmed');
  assert.deepEqual(rentSizes, [165, 165], 'the send re-quotes internally, still for 165 bytes');

  const transaction = unsigned[0];
  assert.equal(transaction.instructions.length, 2);
  const create = transaction.instructions[0];
  assert.ok(create.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID));
  assert.ok(create.keys[0].pubkey.toBase58() === SENDER, 'the sender is the payer of the account creation');
  assert.ok(create.keys[1].pubkey.equals(usdcAssociatedTokenAddress(RECIPIENT)));
  const decoded = decodeTransferCheckedInstruction(transaction.instructions[1]);
  assert.equal(decoded.data.amount, 260000n);
  // The send re-plans internally; both lookups target the recipient's ATA.
  assert.deepEqual(
    checkedAddresses.map((address) => (address as { toBase58(): string }).toBase58()),
    [usdcAssociatedTokenAddress(RECIPIENT).toBase58(), usdcAssociatedTokenAddress(RECIPIENT).toBase58()],
  );
});

test('planSendUsdc: existing recipient account needs nothing', async () => {
  const { connection, calls } = fakeWire();
  assert.deepEqual(
    await planSendUsdc({ ...baseInput('270000', connection), fromAddress: SENDER }),
    { needsRecipientAccount: false, rentLamports: 0 },
  );
  assert.equal(calls.rent, 0, 'no rent quote when the account already exists');
  await assert.rejects(
    planSendUsdc({
      ...baseInput('12.5', connection),
      fromAddress: SENDER,
    }),
    /atomic unsigned-integer string/,
  );
});

test('over-balance: failed at build, the signer and the network are never used', async () => {
  const { connection, calls } = fakeWire();
  const { signTransaction, unsigned } = signingHarness();

  const result = asFailed(await sendUsdcOnSolana({ ...baseInput('1500000', connection), signTransaction }));

  assert.equal(result.status, 'failed');
  assert.equal(result.step, 'build');
  assert.match(result.message, /exceeds the USDC balance/);
  assert.equal(unsigned.length, 0, 'the signer is never called');
  assert.deepEqual(calls, { accountInfo: 0, rent: 0, blockhash: 0, signatures: 0, send: 0, confirm: 0 });

  const malformed = asFailed(
    await sendUsdcOnSolana({ ...baseInput('12.5', connection), signTransaction }),
  );
  assert.equal(malformed.step, 'build');
  assert.deepEqual(calls, { accountInfo: 0, rent: 0, blockhash: 0, signatures: 0, send: 0, confirm: 0 });
});

test('signer rejects: cancelled and nothing is sent', async () => {
  const { connection, calls } = fakeWire();
  const { signTransaction, unsigned } = signingHarness('reject');

  const result = await sendUsdcOnSolana({ ...baseInput('280000', connection), signTransaction });

  assert.deepEqual(result, { status: 'cancelled' });
  assert.equal(unsigned.length, 1);
  assert.equal(calls.send, 0);
  assert.equal(calls.confirm, 0);
});

test('unserializable signed transaction: failed at sign, nothing sent', async () => {
  const { connection, calls } = fakeWire();
  const { signTransaction } = signingHarness('unserializable');

  const result = asFailed(await sendUsdcOnSolana({ ...baseInput('290000', connection), signTransaction }));

  assert.equal(result.status, 'failed');
  assert.equal(result.step, 'sign');
  assert.equal(calls.send, 0);
});

// #1122: a send the RPC refused outright was never accepted, so it is a plain
// failure, and a retry runs the transfer again from the start.
test('send refused by the RPC: failed at send, a retry builds and sends again', async () => {
  let refuse = true;
  const { connection, calls } = fakeWire({
    send: () => {
      if (refuse) throw new SendTransactionError({
        action: 'send', signature: '', transactionMessage: 'Transaction simulation failed',
      });
      return 'sig-1';
    },
  });
  const { signTransaction, unsigned } = signingHarness();
  const input = baseInput('300000', connection);

  const first = asFailed(await sendUsdcOnSolana({ ...input, signTransaction }));
  assert.equal(first.status, 'failed');
  assert.equal(first.step, 'send');
  assert.equal(calls.send, 1, 'exactly one send attempt inside the call');
  assert.equal(calls.confirm, 0);
  assert.equal(unsigned.length, 1);

  refuse = false;
  const retry = await sendUsdcOnSolana({ ...input, signTransaction });
  assert.deepEqual(retry, { status: 'confirmed', signature: 'sig-1' });
  assert.equal(calls.send, 2);
  assert.equal(unsigned.length, 2);
});

// A signer that gives no `.signature` (Move's deposit harness does this) still
// sends: the signature comes back from the RPC, so nothing is checked later.
test('signed transaction with no signature: a good send still returns confirmed', async () => {
  const { connection, calls } = fakeWire();
  const { signTransaction, unsigned } = signingHarness('no-signature');

  const result = await sendUsdcOnSolana({ ...baseInput('330000', connection), signTransaction });

  assert.deepEqual(result, { status: 'confirmed', signature: 'sig-1' });
  assert.equal(calls.send, 1);
  assert.equal(unsigned.length, 1);
});

// With no signature there is nothing to check later, so a send that threw
// without an RPC rejection is a plain failure at send, and nothing is saved.
test('signed transaction with no signature: a send error that is not a rejection is failed at send, nothing saved', async () => {
  let dropped = true;
  const { connection, calls } = fakeWire({
    send: () => {
      if (dropped) throw new Error('fetch failed');
      return 'sig-1';
    },
  });
  const { signTransaction, unsigned } = signingHarness('no-signature');
  const input = baseInput('340000', connection);

  const first = asFailed(await sendUsdcOnSolana({ ...input, signTransaction }));
  assert.equal(first.status, 'failed');
  assert.equal(first.step, 'send');
  assert.equal(calls.send, 1);

  // Nothing was saved, so the retry builds and sends again rather than checking.
  dropped = false;
  const retry = await sendUsdcOnSolana({ ...input, signTransaction });
  assert.deepEqual(retry, { status: 'confirmed', signature: 'sig-1' });
  assert.equal(calls.send, 2);
  assert.equal(unsigned.length, 2);
});

// #1122: a send that failed without the RPC answering (a timeout) may still
// have reached the network, so it is unknown: checked, never sent again.
test('send with no RPC answer: unknown with the signature, and no resend while the blockhash may be valid', async () => {
  let dropped = true;
  const { connection, calls, handlers } = fakeWire({
    send: () => {
      if (dropped) throw new Error('fetch failed');
      return 'sig-2';
    },
  });
  const { signTransaction, unsigned } = signingHarness();
  const input = baseInput('320000', connection);

  const first = await sendUsdcOnSolana({ ...input, signTransaction });
  assert.deepEqual(first, { status: 'unknown', signature: SIG_TEXT });

  // Still inside the blockhash's validity and the chain has no record: no send.
  handlers.blockHeight = () => 333;
  handlers.signatureStatuses = () => [null];
  assert.deepEqual(await sendUsdcOnSolana({ ...input, signTransaction }), { status: 'unknown', signature: SIG_TEXT });
  assert.equal(calls.send, 1, 'no second send while the first may still land');
  assert.equal(unsigned.length, 1, 'nothing is built again');

  // Past the last valid height the chain cannot land it: failed, money safe.
  handlers.blockHeight = () => 334;
  const expired = asFailed(await sendUsdcOnSolana({ ...input, signTransaction }));
  assert.equal(expired.status, 'failed');
  assert.equal(expired.step, 'confirm');
  assert.equal(calls.send, 1);

  // With the record cleared, the next swipe builds and sends a new transfer.
  dropped = false;
  const retry = await sendUsdcOnSolana({ ...input, signTransaction });
  assert.deepEqual(retry, { status: 'confirmed', signature: 'sig-2' });
  assert.equal(calls.send, 2);
  assert.equal(unsigned.length, 2);
});

test('confirm does not arrive: unknown with the signature; the check finds it confirmed and never sends', async () => {
  const { connection, calls, handlers } = fakeWire({
    confirm: () => {
      throw new Error('Transaction was not confirmed in 30.00 seconds');
    },
  });
  const { signTransaction, unsigned } = signingHarness();
  const input = baseInput('310000', connection);

  const first = await sendUsdcOnSolana({ ...input, signTransaction });
  assert.deepEqual(first, { status: 'unknown', signature: 'sig-1' });
  assert.equal(calls.send, 1);

  // A retry with the same inputs only checks the chain, and the chain has it.
  const statusSignatures: string[][] = [];
  handlers.signatureStatuses = (signatures) => {
    statusSignatures.push(signatures);
    return [{ err: null, confirmationStatus: 'confirmed' }];
  };
  const repeat = await sendUsdcOnSolana({ ...input, signTransaction });

  assert.deepEqual(repeat, { status: 'confirmed', signature: 'sig-1' });
  assert.equal(calls.send, 1, 'no second send when the chain confirmed the first');
  assert.equal(unsigned.length, 1, 'nothing is built or signed again');
  assert.deepEqual(statusSignatures, [['sig-1']]);
});

test('landed send: the check resolves to confirmed even though the balance now sits below the amount', async () => {
  const { connection, calls, handlers } = fakeWire({
    confirm: () => {
      throw new Error('Transaction was not confirmed in 30.00 seconds');
    },
  });
  const { signTransaction } = signingHarness();
  const input = baseInput('310100', connection);
  const first = await sendUsdcOnSolana({ ...input, signTransaction });
  assert.deepEqual(first, { status: 'unknown', signature: 'sig-1' });

  handlers.signatureStatuses = () => [{ err: null, confirmationStatus: 'finalized' }];
  // The send landed, so the wallet balance is now below the amount.
  const repeat = await sendUsdcOnSolana({ ...input, balanceAtomic: '1000', signTransaction });
  assert.deepEqual(repeat, { status: 'confirmed', signature: 'sig-1' });
  assert.equal(calls.send, 1);
});

test('a failing chain lookup stays unknown and sends nothing', async () => {
  const { connection, calls, handlers } = fakeWire({
    confirm: () => {
      throw new Error('Transaction was not confirmed in 30.00 seconds');
    },
  });
  const { signTransaction, unsigned } = signingHarness();
  const input = baseInput('500000', connection);

  const first = await sendUsdcOnSolana({ ...input, signTransaction });
  assert.deepEqual(first, { status: 'unknown', signature: 'sig-1' });

  handlers.signatureStatuses = () => {
    throw new Error('rpc unavailable');
  };
  const repeat = await sendUsdcOnSolana({ ...input, signTransaction });

  assert.deepEqual(repeat, { status: 'unknown', signature: 'sig-1' });
  assert.equal(calls.send, 1, 'the lookup failure must not lead to a duplicate send');
  assert.equal(unsigned.length, 1);
});

test('a transaction rejected on chain: failed at confirm with the signature, and a retry sends again', async () => {
  const { connection, calls, handlers } = fakeWire({
    confirm: () => ({ value: { err: { InstructionError: [0, 'Custom'] } } }),
  });
  const { signTransaction } = signingHarness();

  const first = asFailed(await sendUsdcOnSolana({ ...baseInput('700000', connection), signTransaction }));
  assert.equal(first.step, 'confirm');
  assert.match(first.message, /rejected the transfer/);
  assert.equal(first.signature, 'sig-1');

  // Solana finished it with an error: nothing is saved, so the retry sends.
  handlers.send = () => 'sig-2';
  handlers.confirm = () => ({ value: { err: null } });
  const repeat = await sendUsdcOnSolana({ ...baseInput('700000', connection), signTransaction });

  assert.deepEqual(repeat, { status: 'confirmed', signature: 'sig-2' });
  assert.equal(calls.send, 2);
});

// The check itself, on its own: what the chain says decides the verdict.
test('checkSavedSend: confirmed, rejected, still processing, and not found before and after the blockhash expires', async () => {
  const record = { signature: 'sig-9', lastValidBlockHeight: 333 };
  const check = async (status: SignatureStatusMock, blockHeight = 100) => {
    const { connection } = fakeWire({
      blockHeight: () => blockHeight,
      signatureStatuses: () => [status],
    });
    return checkSavedSend(connection, record);
  };

  assert.equal(await check({ err: null, confirmationStatus: 'finalized' }), 'confirmed');
  assert.equal(await check({ err: null, confirmationStatus: 'confirmed' }), 'confirmed');
  assert.equal(await check({ err: null, confirmationStatus: 'processed' }), 'unknown');
  assert.equal(await check({ err: { InstructionError: [0, 'Custom'] }, confirmationStatus: 'finalized' }), 'failed');
  assert.equal(await check(null, 333), 'unknown', 'the last valid height itself is still valid');
  assert.equal(await check(null, 334), 'failed', 'past the last valid height the send cannot land');

  const { connection: heightDown } = fakeWire({ blockHeight: () => { throw new Error('rpc down'); } });
  assert.equal(await checkSavedSend(heightDown, record), 'unknown');

  const { connection: statusDown } = fakeWire({
    blockHeight: () => 500,
    signatureStatuses: () => { throw new Error('rpc down'); },
  });
  assert.equal(await checkSavedSend(statusDown, record), 'unknown');
});

test('checkUnresolvedSend: no saved send means null, nothing is checked or sent', async () => {
  const { connection, calls } = fakeWire();
  assert.equal(
    await checkUnresolvedSend({ fromAddress: SENDER, toAddress: RECIPIENT, amountAtomic: '999999', connection }),
    null,
  );
  assert.deepEqual(calls, { accountInfo: 0, rent: 0, blockhash: 0, signatures: 0, send: 0, confirm: 0 });
});
