/**
 * Move swap step tests (issue #1045). The fixture is a recorded, real
 * POST /swap/order signable response: its top-level `_source` names the
 * endpoint, the request body and the public taker address. Re-record only on
 * purpose — runSwapStep runs the network, validation, simulation, finalize and
 * execute seams as stubs here, but the assertions below depend on the
 * recorded order's reviewed numbers (inAmountAtomic 10000000; disclosed fees
 * 5000 + 2262 + 0 lamports).
 */

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import test from 'node:test';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Connection, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';

import {
  MoveStepCancelled as MoveStepCancelledShared,
  MoveStepFailed as MoveStepFailedShared,
} from '../wallet/move/move-errors';
import type { MoveSwapStepDependencies, MoveSwapStepInput } from './swap.step';
import { MoveStepCancelled, MoveStepFailed, MoveStepUnknown, runSwapStep } from './swap.step';
import { SwapValidationRefusal, validateSwapTransactionForSigning } from './swap-transaction-validation';
import type { SwapExecuteResponse, SwapOrderResponse } from './swap.types';

const fixture = JSON.parse(
  fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__', 'order-signable.json'),
    'utf8',
  ),
) as SwapOrderResponse & { _source: { request: { taker: string } } };

// The public exchange address the order was recorded for; never a team wallet.
const takerAddress = fixture._source.request.taker;

interface SeamCall {
  seam: string;
  arg: unknown;
}

function suppressWarn(): { lines: unknown[][]; restore: () => void } {
  const original = console.warn;
  const lines: unknown[][] = [];
  console.warn = ((...args: unknown[]) => {
    lines.push(args);
  }) as typeof console.warn;
  return { lines, restore: () => (console.warn = original) };
}

interface SeamsOptions {
  order?: SwapOrderResponse;
  simulationRefusal?: SwapValidationRefusal;
  executeResponse?: Partial<SwapExecuteResponse>;
  /** The execute seam throws instead of answering (the request was lost). */
  executeError?: unknown;
  amountAtomic?: string;
  slippageBps?: number;
  signRejected?: boolean;
}

interface SeamsHarness {
  seams: MoveSwapStepDependencies;
  input: MoveSwapStepInput;
  calls: SeamCall[];
}

/**
 * Record and stub exactly the seams runSwapStep leaves open; the wallet is a
 * test input, so its signing is recorded here into the same call list.
 */
function createSeams(options: SeamsOptions = {}): SeamsHarness {
  const calls: SeamCall[] = [];
  const order = options.order ?? fixture;
  const seams: MoveSwapStepDependencies = {
    createSwapOrder: async (request) => {
      calls.push({ seam: 'order', arg: request });
      return order;
    },
    validateSwapTransactionForSigning: async (req) => {
      calls.push({ seam: 'validate', arg: req });
      return { transaction: VersionedTransaction.deserialize(Buffer.from(req.transactionBase64, 'base64')) };
    },
    simulateValidatedSwap: async (req) => {
      calls.push({ seam: 'simulate', arg: req });
      if (options.simulationRefusal) throw options.simulationRefusal;
      return {
        balanceChanges: { nativeLamports: { before: '0', after: '0', delta: '0' }, tokens: [] },
      };
    },
    finalizeWalletSignedSwapTransaction: async (req) => {
      calls.push({ seam: 'finalize', arg: req });
      return req.signedTransaction;
    },
    executeSwap: async (req) => {
      calls.push({ seam: 'execute', arg: req });
      if (options.executeError !== undefined) throw options.executeError;
      return {
        outcome: 'confirmed',
        signature: 'execute-signature-1',
        slot: '10',
        code: null,
        message: null,
        totalInputAmountAtomic: fixture.inAmountAtomic,
        totalOutputAmountAtomic: fixture.outAmountAtomic,
        inputAmountResultAtomic: fixture.inAmountAtomic,
        outputAmountResultAtomic: '555',
        ...options.executeResponse,
      };
    },
  };
  const input: MoveSwapStepInput = {
    inputMint: fixture.inputMint,
    outputMint: fixture.outputMint,
    amountAtomic: options.amountAtomic ?? fixture.inAmountAtomic,
    slippageBps: options.slippageBps,
    wallet: {
      address: takerAddress,
      signTransaction: (transaction) => {
        calls.push({ seam: 'sign', arg: transaction });
        return options.signRejected ? Promise.reject(new Error('User rejected the request.')) : Promise.resolve(transaction);
      },
    },
    connection: {} as Connection,
  };
  return { seams, input, calls };
}

test('signable order and signing wallet: order, validate, simulate, sign, finalize, execute in order', async () => {
  const { seams, input, calls } = createSeams();
  const result = await runSwapStep(input, seams);
  assert.deepEqual(
    calls.map((call) => call.seam),
    ['order', 'validate', 'simulate', 'sign', 'finalize', 'execute'],
  );
  assert.deepEqual(calls[0].arg, {
    inputMint: fixture.inputMint,
    outputMint: fixture.outputMint,
    amountAtomic: fixture.inAmountAtomic,
    taker: takerAddress,
  });
  assert.equal('slippageBps' in (calls[0].arg as object), false);
  const validate = calls[1].arg as { transactionBase64: string; walletAddress: string };
  assert.equal(validate.transactionBase64, fixture.transaction);
  assert.equal(validate.walletAddress, takerAddress);
  const simulate = calls[2].arg as Record<string, unknown>;
  // The order's reviewed amounts, the same words the Swap controller passes:
  // input 10000000 (the recorded order's provider fee in the input mint is
  // null) and the disclosed network cost 5000 + 2262 + 0 lamports.
  assert.equal(simulate.inputAmountAtomic, '10000000');
  assert.equal(simulate.maximumInputAmountAtomic, '10000000');
  assert.equal(simulate.maximumNetworkCostLamports, '7262');
  assert.equal(simulate.minimumOutAmountAtomic, fixture.minimumOutAmountAtomic);
  assert.equal(simulate.walletAddress, takerAddress);
  assert.ok(calls[3].arg instanceof VersionedTransaction);
  const execute = calls[5].arg as {
    signedTransaction: string;
    requestId: string;
    lastValidBlockHeight: string;
  };
  assert.equal(execute.signedTransaction, fixture.transaction);
  assert.equal(execute.requestId, fixture.requestId);
  assert.equal(execute.lastValidBlockHeight, fixture.lastValidBlockHeight);
  assert.deepEqual(result, { signature: 'execute-signature-1', outputAmountAtomic: '555' });
});

test('wallet rejecting the prompt: MoveStepCancelled and executeSwap never called', async () => {
  const warn = suppressWarn();
  try {
    const { seams, input, calls } = createSeams({ signRejected: true });
    await assert.rejects(
      runSwapStep(input, seams),
      (error: unknown) =>
        error instanceof MoveStepCancelled && error instanceof MoveStepCancelledShared,
    );
    assert.deepEqual(
      calls.map((call) => call.seam),
      ['order', 'validate', 'simulate', 'sign'],
    );
  } finally {
    warn.restore();
  }
});

test('simulation refusing: MoveStepFailed with plain words only, wallet never asked to sign', async () => {
  const refusal = new SwapValidationRefusal(
    'SIMULATION_DATA_UNAVAILABLE',
    'raw validator string',
    { err: 'raw rpc detail' },
  );
  const warn = suppressWarn();
  try {
    const { seams, input, calls } = createSeams({ simulationRefusal: refusal });
    await assert.rejects(
      runSwapStep(input, seams),
      (error: unknown) => {
        const failed = error as MoveStepFailed;
        assert.ok(failed instanceof MoveStepFailed && failed instanceof MoveStepFailedShared);
        assert.equal(failed.step, 'swap');
        // The step's plain words are reason + action of the plain kind, joined.
        assert.equal(failed.message, 'Swaps are unavailable right now. Try again in a minute.');
        assert.ok(!failed.message.includes('raw validator string'));
        return true;
      },
    );
    assert.deepEqual(
      calls.map((call) => call.seam),
      ['order', 'validate', 'simulate'],
    );
    // The raw refusal reached console.warn only.
    assert.ok(warn.lines.length >= 1);
    assert.ok(JSON.stringify(warn.lines[0]).includes('raw validator string'));
  } finally {
    warn.restore();
  }
});

test('unknown execute outcome: MoveStepUnknown carrying the signature', async () => {
  const warn = suppressWarn();
  try {
    const { seams, input, calls } = createSeams({
      executeResponse: { outcome: 'unknown', signature: 'unknown-signature-2' },
    });
    await assert.rejects(
      runSwapStep(input, seams),
      (error: unknown) =>
        error instanceof MoveStepUnknown && (error as MoveStepUnknown).signature === 'unknown-signature-2',
    );
    assert.deepEqual(
      calls.map((call) => call.seam),
      ['order', 'validate', 'simulate', 'sign', 'finalize', 'execute'],
    );
    // An unknown outcome is not a failure: nothing was logged.
    assert.equal(warn.lines.length, 0);
  } finally {
    warn.restore();
  }
});

test('executeSwap throwing after the wallet signed: MoveStepUnknown with the signed transaction signature (#1060)', async () => {
  const warn = suppressWarn();
  try {
    const { seams, input, calls } = createSeams({ executeError: new Error('the execute request was lost') });
    // The recorded order's signed signature: the key the run records while
    // the execute outcome stays unknown.
    const order = fixture as Extract<SwapOrderResponse, { kind: 'signable' }>;
    const signedSignature = bs58.encode(
      VersionedTransaction.deserialize(Buffer.from(order.transaction, 'base64')).signatures[0],
    );
    await assert.rejects(
      runSwapStep(input, seams),
      (error: unknown) =>
        error instanceof MoveStepUnknown && (error as MoveStepUnknown).signature === signedSignature,
    );
    assert.deepEqual(
      calls.map((call) => call.seam),
      ['order', 'validate', 'simulate', 'sign', 'finalize', 'execute'],
    );
    // The raw error reached console.warn only; the leg surfaces Move words.
    assert.ok(warn.lines.length >= 1);
    assert.ok(JSON.stringify(warn.lines).includes('the execute request was lost'));
  } finally {
    warn.restore();
  }
});

test('a definite on-chain failure result stays MoveStepFailed — nothing moved, Retry may run the leg', async () => {
  const warn = suppressWarn();
  try {
    const { seams, input, calls } = createSeams({
      executeResponse: { outcome: 'failed', message: 'The transaction failed on Solana.', code: null },
    });
    await assert.rejects(
      runSwapStep(input, seams),
      (error: unknown) => {
        const failed = error as MoveStepFailed;
        assert.ok(failed instanceof MoveStepFailed && failed instanceof MoveStepFailedShared);
        assert.ok(!(error instanceof MoveStepUnknown));
        assert.equal(failed.step, 'swap');
        return true;
      },
    );
    assert.equal(calls.length, 6);
  } finally {
    warn.restore();
  }
});

test('order that is not signable: MoveStepFailed before any validation or prompting', async () => {
  const quoteOnly = {
    ...fixture,
    kind: 'quote',
    taker: null,
    transaction: null,
    lastValidBlockHeight: null,
  } as unknown as SwapOrderResponse;
  const warn = suppressWarn();
  try {
    const { seams, input, calls } = createSeams({ order: quoteOnly });
    await assert.rejects(
      runSwapStep(input, seams),
      (error: unknown) => {
        const failed = error as MoveStepFailed;
        assert.ok(failed instanceof MoveStepFailed);
        assert.equal(failed.step, 'swap');
        assert.equal(failed.message, "This swap couldn't be built. Try a different amount.");
        return true;
      },
    );
    assert.deepEqual(
      calls.map((call) => call.seam),
      ['order'],
    );
  } finally {
    warn.restore();
  }
});

test('slippageBps and a chosen amount are forwarded into the order request', async () => {
  const { seams, input, calls } = createSeams({
    amountAtomic: '7000000',
    slippageBps: 100,
  });
  const result = await runSwapStep(input, seams);
  assert.deepEqual(result, { signature: 'execute-signature-1', outputAmountAtomic: '555' });
  assert.deepEqual(calls[0].arg, {
    inputMint: fixture.inputMint,
    outputMint: fixture.outputMint,
    amountAtomic: '7000000',
    slippageBps: 100,
    taker: takerAddress,
  });
});

test('the real signability check (fee payer = wallet, only signer = wallet) runs on the recorded order', async () => {
  const { seams, input, calls } = createSeams();
  const realValidate = validateSwapTransactionForSigning;
  seams.validateSwapTransactionForSigning = async (req) => {
    calls.push({ seam: 'validate', arg: req });
    return realValidate(req);
  };
  const result = await runSwapStep(input, seams);
  assert.deepEqual(
    calls.map((call) => call.seam),
    ['order', 'validate', 'simulate', 'sign', 'finalize', 'execute'],
  );
  assert.deepEqual(result, { signature: 'execute-signature-1', outputAmountAtomic: '555' });
});

test('Move saves the signature before execute and trusts expiry only for the reviewed blockhash', async () => {
  for (const refresh of [false, true]) {
    const { seams, input, calls } = createSeams();
    if (refresh) input.wallet.signTransaction = async transaction => {
      transaction.message.recentBlockhash = '11111111111111111111111111111111';
      return transaction;
    };
    let saved = false;
    input.beforeSubmit = async (signature, height) => {
      assert.ok(signature);
      assert.equal(height, refresh ? undefined : Number(fixture.lastValidBlockHeight));
      assert.equal(calls.at(-1)?.seam, 'finalize');
      saved = true;
    };
    await runSwapStep(input, seams);
    assert.ok(saved);
    assert.equal(calls.at(-1)?.seam, 'execute');
  }
});
