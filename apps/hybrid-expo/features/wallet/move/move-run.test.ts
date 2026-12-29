/**
 * Tests for the Move run store (issue #1050): the step loop over stubbed
 * legs — the order of a two-step move, the arrived amount the next step
 * spends (the withdraw's balance after minus before, the swap's output
 * atomic — never the quote), Confirming inside the send calls (the swap and
 * a perps leg), cancel on step 1 (the run is discarded) vs step 2 (stopped),
 * fail + retry skipping finished steps (the leg's message persists, so a
 * reopened run keeps its error line), the unknown step's check-only tap,
 * and the reload of a run killed mid-step.
 *
 * Issue #1059: the balance reads ride the context's `readBalances` (the deps
 * no longer carry any reader) and it rejects on failure — the tests below
 * cover the failed read before a sign (Failed, nothing sent), the failed
 * read and a zero diff after a withdraw (Checking), and the Polymarket
 * deposit's `balanceAtomic` from the real before read.
 *
 * Issue #1061: a wallet with no `signAndSendTransaction` but a `signTransaction`
 * (Privy) sends the perps legs through the built sign-and-send
 * (sign with the wallet, send with `connection.sendRawTransaction`); the
 * `moveSignerGap` unit names the first step the wallet cannot sign; and a
 * sent-then-unconfirmed step keeps the #1060 rule (Checking, never a resend).
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/move/move-run.test.ts features/wallet/move/legs/perps.test.ts
 *
 * AsyncStorage is a native module and cannot run under `tsx`, so it is
 * replaced in `require.cache` before the store is imported (same pattern as
 * move-plan.test.ts); the backing map models the disk, which also lets the
 * production `loadMoveRuns` mapping run in the reload test.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Connection } from '@solana/web3.js';
import type { MovePlace, MoveRun, MoveStep } from './move-plan';
import type { MoveRunContext, MoveRunDependencies } from './move-run-store';
import { createOperationGuard } from '@/features/polymarket/operationGuard';
import { moneyLocation } from './move-plan';
import { MoveStepCancelled, MoveStepFailed, MoveStepUnknown } from './move-errors';

const {
  startMoveRunFromPanel,
  retryMoveRun,
  dismissMoveRun,
  ensureMoveRunsLoaded,
  moveRunSnapshot,
  snapshotForWallet,
  moveRunErrorLine,
  moveSignerGap,
  resetMoveRunStateForTests,
  BALANCE_READ_FAILED,
} = require('./move-run-store') as typeof import('./move-run-store');

const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOL_TOKEN = { address: 'So11111111111111111111111111111111111111112', symbol: 'SOL', name: 'Solana', decimals: 9 };

const polyPlace: MovePlace = { kind: 'app', app: 'polymarket' };
const phoenixPlace: MovePlace = { kind: 'app', app: 'phoenix' };
const pacPlace: MovePlace = { kind: 'app', app: 'pacifica' };
const solPlace: MovePlace = { kind: 'token', token: SOL_TOKEN };

const planOf = (steps: MoveStep[]) => ({ ok: true as const, steps });
const QUOTE = { receiveUi: 50, receiveSymbol: 'USDC', fees: { networkUsd: 0.1, appUsd: 0.1, swapUsd: 0.2, totalUsd: 0.4 }, timeSeconds: 30 };
/** The disk, outside the module cache; `wallet.move.runs.v1` is its one key here. */
const disk = new Map<string, string>();
const RUNS_STORE = 'wallet.move.runs.v1';

/** One storage stub object, whatever file the runtime resolver lands on. */
const asyncStorageStub = {
  getItem: async (key: string) => disk.get(key) ?? null,
  setItem: async (key: string, value: string) => {
    disk.set(key, value);
  },
  removeItem: async (key: string) => {
    disk.delete(key);
  },
};

/* The resolver can land on any of the package's conditions (main / module /
 * react-native), so each existing target file gets the same fake. */
{
  const commonjsId = require.resolve('@react-native-async-storage/async-storage');
  const root = commonjsId.slice(0, commonjsId.lastIndexOf('/'));
  const candidates = [commonjsId, `${root}/src/index.ts`, `${root}/srcAsyncStorage.ts`, `${root}/lib/module/index.js`];
  const fs = require('node:fs') as typeof import('node:fs');
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    require.cache[candidate] = {
      id: candidate,
      filename: candidate,
      loaded: true,
      exports: { __esModule: true, default: asyncStorageStub },
    } as never;
  }
  // An instance an earlier load already ran: patch it in place.
  for (const entry of Object.values(require.cache)) {
    const record = entry as { filename?: string; exports?: { default?: { getItem?: unknown; setItem?: unknown; removeItem?: unknown } } };
    if (!record.filename || !record.filename.includes('@react-native-async-storage')) continue;
    if (record.exports && record.exports.default && 'getItem' in record.exports.default) {
      record.exports.default.getItem = asyncStorageStub.getItem;
      record.exports.default.setItem = asyncStorageStub.setItem;
      record.exports.default.removeItem = asyncStorageStub.removeItem;
    }
  }
}

/** The wallet's Solana balances by mint; the stubs move entries straight. */
const balances = new Map<string, number>([[USDC_MINT, 100]]);

/** The run's wallet; its `readBalances` is the one balance seam now (#1059). */
function context(readBalances?: MoveRunContext['readBalances']): MoveRunContext {
  return {
    solanaAddress: 'W',
    connection: {} as unknown as Connection,
    signTransaction: async (transaction: unknown) => transaction,
    signAndSendTransaction: async () => 'sig',
    signMessage: async (message: Uint8Array) => message,
    polymarketClient: { kind: 'client' },
    polymarketDepositWalletAddress: '0xdw',
    prediction: { owner: { signer: '0xaa', wallet: '0xdw' }, current: () => true, credit: async () => null,
      guard: createOperationGuard({ getItem: async () => null, setItem: async () => assert.fail() }, () => false) },
    readBalances: readBalances ?? (async () => new Map(balances)),
  };
}

/** The run record's storage behind the deps seam, with the #1044 completion rule. */
const saved = new Map<string, MoveRun>();
function storageDeps(): Pick<MoveRunDependencies, 'save' | 'remove'> {
  return {
    save: async (run) => {
      if (run.completed >= run.steps.length) saved.delete(run.id);
      else saved.set(run.id, structuredClone(run));
    },
    remove: async (id) => {
      saved.delete(id);
    },
  };
}

function waitFor(predicate: () => boolean, label: string): Promise<void> {
  return new Promise((resolve) => {
    let attempts = 0;
    const tick = () => {
      attempts += 1;
      if (predicate()) {
        resolve();
        return;
      }
      if (attempts > 400) {
        throw new Error(`did not settle: ${label}`);
      }
      setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
  });
}

beforeEach(() => {
  resetMoveRunStateForTests();
  disk.clear();
  saved.clear();
  balances.clear();
  balances.set(USDC_MINT, 100);
});

it('Profile cannot claim a busy driver, can replace a foreign failure, and checks freshness after disk', async () => {
  const plan = planOf([{ kind: 'deposit', app: 'phoenix', name: 'Phoenix' }]);
  const other = { ...context(), solanaAddress: 'B' };
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let attempts = 0;
  const deps: MoveRunDependencies = {
    ...storageDeps(),
    load: async () => [...saved.values()],
    depositToPhoenix: async () => { attempts++; await pending; throw Error('synthetic failure'); },
  };
  const request = (wallet: MoveRunContext, valid = () => true) =>
    startMoveRunFromPanel(plan, QUOTE as never, solPlace, phoenixPlace, 5, wallet, deps, valid);
  let live = true;
  const stale = request(context(), () => live);
  live = false;
  assert.equal(await stale, false);
  assert.equal(saved.size, 0);
  assert.equal(await request(context()), true);
  await waitFor(() => attempts === 1, 'first driver');
  assert.equal(await request(other), false);
  release();
  await waitFor(() => moveRunSnapshot().phase === 'failed', 'foreign failure');
  assert.equal(await request(context()), false);
  assert.equal(await request(other), true);
  await waitFor(() => moveRunSnapshot().phase === 'failed', 'second driver');
  assert.equal(attempts, 2);
  assert.deepEqual([...saved.values()].map(run => run.solanaOwner), ['W', 'B']);
  let finish!: () => void;
  const removal = dismissMoveRun({ remove: () => new Promise<void>(resolve => { finish = resolve; }) });
  assert.equal(await request({ ...context(), solanaAddress: 'C' }), false);
  finish();
  await removal;
  assert.equal(moveRunSnapshot().run, null);
});

it('blocks a new transfer until a failed receipt read can be retried', async () => {
  let writes = 0;
  const deps: MoveRunDependencies = {
    load: async () => { throw new Error('unavailable'); },
    save: async () => { writes++; },
  };
  await assert.rejects(startMoveRunFromPanel(
    planOf([{ kind: 'withdraw', app: 'polymarket', name: 'Withdraw' }]),
    QUOTE as never, polyPlace, phoenixPlace, 50, context(), deps,
  ), /unavailable/);
  assert.equal(writes, 0);
  assert.equal(moveRunSnapshot().run, null);
  assert.equal(moveRunSnapshot().error, 'Could not check previous moves');
  await ensureMoveRunsLoaded(context(), { load: async () => [] });
  assert.equal(moveRunSnapshot().error, null);
  assert.equal(moveRunSnapshot().phase, 'ready');
});

describe('the step loop (Polymarket → Phoenix 50)', () => {
  it('runs the withdraw then the deposit, saves between steps, and settles done', async () => {
    let ticks = 0;
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawPolymarketToSolana: async (input) => {
        const call = input as { amountUsd?: number; solanaAddress?: string };
        assert.equal(call.amountUsd, 50);
        assert.equal(call.solanaAddress, 'W');
        balances.set(USDC_MINT, 150); // the bridge landed the 50 USDC
        return { transactionId: 'tx1' };
      },
      depositToPhoenix: async () => {
        return { signature: 'sig2' };
      },
      now: () => 1_000_000 + (ticks += 1),
    };
    const started = await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      QUOTE as never,
      polyPlace,
      phoenixPlace,
      50,
      context(),
      deps,
    );
    assert.equal(started, true);
    await waitFor(() => moveRunSnapshot().phase === 'done', 'both steps settle');
    const snapshot = moveRunSnapshot();
    const { run, feesUsd } = snapshot;
    assert.ok(run);
    assert.equal(run.completed, 2);
    assert.deepEqual(moneyLocation(run), { where: 'Phoenix', amountUi: 50, symbol: 'USDC' });
    assert.equal(feesUsd, 0.4);
    assert.ok(snapshot.doneAt !== null);
    assert.ok(snapshot.ranMs !== null && snapshot.ranMs >= 0);
    // The record is gone from storage once every step completed.
    assert.equal(saved.size, 0);
    // The balances refreshed after each settled step (two bumps: one per settle).
    const tickAfter = moveRunSnapshot().refreshTick;
    await dismissMoveRun();
    assert.equal(moveRunSnapshot().run, null);
    assert.equal(moveRunSnapshot().phase, 'ready');
    assert.equal(moveRunSnapshot().refreshTick, tickAfter + 1);
  });

  it('spends what the withdraw delivered (balance after minus before), not the quote', async () => {
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawPolymarketToSolana: async () => {
        balances.set(USDC_MINT, 149); // 49 arrived; 1 stayed with the bridge
        return { transactionId: 'tx1' };
      },
      depositToPhoenix: async (input) => {
        const call = input as { amountUi?: number };
        assert.equal(call.amountUi, 49);
        return { signature: 'sig2' };
      },
      now: () => 2_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      QUOTE as never,
      polyPlace,
      phoenixPlace,
      50,
      context(),
      deps,
    );
    await waitFor(() => moveRunSnapshot().phase === 'done', 'the run settles');
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.deepEqual(moneyLocation(run), { where: 'Phoenix', amountUi: 49, symbol: 'USDC' });
  });
});

describe('SOL → Phoenix: the swap amount is what actually arrived', () => {
  it('swaps the typed amount, shows Confirming in the prompt, and deposits the swap output', async () => {
    const confirmingSeen: string[] = [];
    const swapCalls: Record<string, unknown>[] = [];
    const depositCalls: { amountUi?: number }[] = [];
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      runSwapStep: async (input) => {
        const call = input as {
          amountAtomic?: string;
          wallet?: { signTransaction?: (transaction: unknown) => Promise<unknown> };
        };
        swapCalls.push(call as Record<string, unknown>);
        const prompt = call.wallet?.signTransaction?.(Symbol('tx'));
        confirmingSeen.push(moveRunSnapshot().phase);
        await prompt;
        return { signature: 'sig-swap', outputAmountAtomic: '48500000' };
      },
      depositToPhoenix: async (input) => {
        depositCalls.push(input as { amountUi?: number });
        return { signature: 'sig2' };
      },
      now: () => 3_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'swap', fromSymbol: 'SOL', toSymbol: 'USDC', name: 'Swapping SOL → USDC' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      { ...QUOTE, receiveSymbol: 'USDC' } as never,
      solPlace,
      phoenixPlace,
      50,
      context(),
      deps,
    );
    await waitFor(() => moveRunSnapshot().phase === 'done', 'swap and deposit settle');
    // 50 SOL at 9 decimals, read from the typed amount.
    assert.equal(swapCalls.length, 1);
    assert.equal(swapCalls[0].amountAtomic, '50000000000');
    // The wallet prompt gate has the panel showing Confirming inside the call.
    assert.deepEqual(confirmingSeen, ['confirming']);
    // The deposit spends the 48.5 that actually arrived, not the quote's 50.
    assert.equal(depositCalls.length, 1);
    assert.equal(depositCalls[0].amountUi, 48.5);
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.deepEqual(moneyLocation(run), { where: 'Phoenix', amountUi: 48.5, symbol: 'USDC' });
  });
});

describe('Confirming inside a perps wallet prompt', () => {
  it('shows Confirming while the Phoenix withdraw send opens and running again after it', async () => {
    const phasesInside: string[] = [];
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawFromPhoenix: async (input) => {
        const call = input as { wallet?: { signAndSendTransaction?: (transaction: unknown) => Promise<string> } };
        const gate = call.wallet?.signAndSendTransaction?.({ tx: 'phoenix-withdraw' });
        if (!gate) throw new MoveStepFailed('withdraw', 'the gated signer was not handed to the leg');
        phasesInside.push(moveRunSnapshot().phase);
        await gate;
        phasesInside.push(moveRunSnapshot().phase);
        balances.set(USDC_MINT, 150); // the withdraw landed its 50 USDC
        return { signature: 'sig-wd' };
      },
      now: () => 8_000_000,
    };
    await startMoveRunFromPanel(
      planOf([{ kind: 'withdraw', app: 'phoenix', name: 'Withdrawing from Phoenix' }]),
      QUOTE as never,
      polyPlace,
      phoenixPlace,
      50,
      context(),
      deps,
    );
    await waitFor(() => moveRunSnapshot().phase === 'done', 'the withdraw settles');
    // Confirming while the wallet prompt is open, back to running after it.
    assert.deepEqual(phasesInside, ['confirming', 'running']);
  });
});

describe('cancel, stop and fail', () => {
  it('discards the run on a step-1 cancel: ready again, nothing saved', async () => {
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawPolymarketToSolana: async () => {
        throw new MoveStepCancelled();
      },
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      QUOTE as never,
      polyPlace,
      phoenixPlace,
      50,
      context(),
      deps,
    );
    await waitFor(() => moveRunSnapshot().run === null, 'the run is discarded');
    const snapshot = moveRunSnapshot();
    assert.equal(snapshot.phase, 'ready');
    assert.equal(snapshot.error, null);
    assert.equal(saved.size, 0);
  });

  it('stops on a step-2 cancel and keeps the record with the stopped flag', async () => {
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawPolymarketToSolana: async () => {
        balances.set(USDC_MINT, 150);
        return { transactionId: 'tx1' };
      },
      depositToPhoenix: async () => {
        throw new MoveStepCancelled();
      },
      now: () => 4_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      QUOTE as never,
      polyPlace,
      phoenixPlace,
      50,
      context(),
      deps,
    );
    await waitFor(() => moveRunSnapshot().run?.cancelledAt != null, 'the step is stopped');
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.equal(run.cancelledAt, 1);
    assert.equal(moveRunErrorLine(run), 'You cancelled this step. Nothing was sent.');
    assert.equal(saved.get(run.id)?.cancelledAt, 1);
  });

  it('fails a step-2 leg error, retries from it, and never re-runs step 1', async () => {
    let withdrawCalls = 0;
    let depositCalls = 0;
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawPolymarketToSolana: async () => {
        withdrawCalls += 1;
        balances.set(USDC_MINT, 150);
        return { transactionId: 'tx1' };
      },
      depositToPhoenix: async () => {
        depositCalls += 1;
        if (depositCalls === 1) {
          throw new MoveStepFailed('deposit', 'Deposit failed');
        }
        return { signature: 'sig2' };
      },
      now: () => 5_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      QUOTE as never,
      polyPlace,
      phoenixPlace,
      50,
      context(),
      deps,
    );
    await waitFor(() => moveRunSnapshot().phase === 'failed', 'the deposit fails');
    const { run, error } = moveRunSnapshot();
    assert.ok(run);
    assert.equal(run.failedAt, 1);
    assert.equal(error, 'Deposit failed');
    assert.equal(moveRunErrorLine(run), 'Deposit failed');
    // The leg's message persists with the failure: a reopened run keeps it.
    assert.equal(saved.get(run.id)?.failedMessage, 'Deposit failed');
    assert.equal(saved.get(run.id)?.failedAt, 1);
    const tickOnFail = moveRunSnapshot().refreshTick;
    assert.ok(tickOnFail >= 1);

    await retryMoveRun(context(), deps);
    await waitFor(() => moveRunSnapshot().phase === 'done', 'the retry settles');
    assert.equal(withdrawCalls, 1);
    assert.equal(depositCalls, 2);
  });
});

function usdcReceipt(signature: string, amount: number, owner = 'W', mint = USDC_MINT) {
  const row = (units: number) => ({ accountIndex: 1, mint, owner,
    uiTokenAmount: { decimals: 6, amount: String(units * 1_000_000) } });
  return {
    transaction: { signatures: [signature], message: {
      accountKeys: [{ signer: true, pubkey: { toBase58: () => 'W' } }, { signer: false }],
    } },
    meta: { err: null, preTokenBalances: [row(100)], postTokenBalances: [row(100 + amount)] },
  } as never;
}

describe('the unknown step and its check-only tap', () => {
  it('marks the sent-but-unsettled swap unknown, and the tap re-checks without re-running the leg', async () => {
    const swapCalls: unknown[] = [];
    const depositCalls: unknown[] = [];
    const confirmCalls: string[] = [];
    const checkContext: MoveRunContext = {
      ...context(),
      connection: {
        getParsedTransaction: async (signature: string) => usdcReceipt(signature, 49),
        getSignatureStatuses: async (signatures: string[]) => {
          confirmCalls.push(...signatures);
          return {
            value: signatures.map((signature) => ({ err: null, confirmationStatus: 'confirmed', slot: 1, confirmations: 1 })),
          };
        },
      } as unknown as Connection,
    };
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      runSwapStep: async () => {
        swapCalls.push(1);
        balances.set(USDC_MINT, 149); // 49 USDC landed while the answer was lost
        throw new MoveStepUnknown('sig-unknown');
      },
      depositToPhoenix: async (input) => {
        depositCalls.push(input);
        return { signature: 'sig2' };
      },
      now: () => 6_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'swap', fromSymbol: 'SOL', toSymbol: 'USDC', name: 'Swapping SOL → USDC' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      QUOTE as never,
      solPlace,
      phoenixPlace,
      50,
      checkContext,
      deps,
    );
    await waitFor(() => moveRunSnapshot().run?.unknownAt != null, 'the step is unknown');
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.equal(run.unknownAt, 0);
    assert.equal(run.stepResults[0], 'sig-unknown');
    assert.equal(swapCalls.length, 1);
    assert.equal(depositCalls.length, 0);

    // The tap: only the status check runs (one signature status read), and the
    // run continues from what the check settled — the deposit spends the 49.
    await retryMoveRun(checkContext, deps);
    await waitFor(() => moveRunSnapshot().phase === 'done', 'the check settles the run');
    assert.equal(swapCalls.length, 1);
    assert.deepEqual(confirmCalls, ['sig-unknown']);
    assert.equal(depositCalls.length, 1);
    const settled = (depositCalls[0] ?? {}) as { amountUi?: number };
    assert.equal(settled.amountUi, 49);
  });
});

describe('the app reload', () => {
  const interrupted = (): MoveRun => ({
    id: 'interrupted', solanaOwner: 'W', createdAt: 900, from: solPlace, to: phoenixPlace, amountUi: 2,
    steps: [
      { kind: 'swap', fromSymbol: 'SOL', toSymbol: 'USDC', name: 'Swap' },
      { kind: 'deposit', app: 'phoenix', name: 'Deposit' },
    ],
    completed: 0, runningStep: 0, failedAt: null, unknownAt: null, cancelledAt: null,
    stepResults: ['sig', ''], heldAmountUi: 2, heldSymbol: 'SOL',
  });

  function savedPhoenix(): MoveRun {
    return {
      ...interrupted(), from: phoenixPlace, to: solPlace, heldSymbol: 'USDC',
      steps: [
        { kind: 'withdraw', app: 'phoenix', name: 'Withdrawal' },
        { kind: 'swap', fromSymbol: 'USDC', toSymbol: 'SOL', name: 'Swap' },
      ],
    };
  }

  it('restored unsigned, failed and cancelled Phoenix withdrawals never retry with a previous hold', async () => {
    let calls = 0;
    const deps = { withdrawFromPhoenix: async () => { calls++; return { signature: 'unexpected' }; } };
    for (const mark of [{}, { failedAt: 0 }, { cancelledAt: 0 }]) {
      resetMoveRunStateForTests();
      disk.set(RUNS_STORE, JSON.stringify([{ ...savedPhoenix(), runningStep: null, stepResults: ['', ''], ...mark }]));
      await ensureMoveRunsLoaded(context(), deps);
      await retryMoveRun(context(), deps);
      await ensureMoveRunsLoaded(context(), deps);
      assert.equal(moveRunSnapshot().phase, 'failed');
      assert.equal(calls, 0);
      await dismissMoveRun();
      assert.equal(moveRunSnapshot().run, null);
    }
  });

  it('checks a saved Phoenix signature and spends only its settled output on the remaining step', async () => {
    const ctx = context();
    let checks = 0, withdrawals = 0;
    const inputs: string[] = [];
    ctx.connection.getParsedTransaction = async signature => usdcReceipt(signature, 2);
    ctx.connection.getSignatureStatuses = async () => ({
      context: { slot: 1 }, value: [++checks === 1 ? null :
        { slot: 1, confirmations: 1, confirmationStatus: 'confirmed', err: null }],
    });
    const deps: MoveRunDependencies = {
      withdrawFromPhoenix: async () => { withdrawals++; return { signature: 'unexpected' }; },
      runSwapStep: async (input) => {
        inputs.push(input.amountAtomic);
        return { signature: 'swap', outputAmountAtomic: '1200000' };
      },
    };
    disk.set(RUNS_STORE, JSON.stringify([savedPhoenix()]));
    await ensureMoveRunsLoaded(ctx, deps);
    await retryMoveRun(ctx, deps);
    assert.equal(moveRunSnapshot().run?.unknownAt, 0);
    assert.deepEqual(inputs, []);
    await retryMoveRun(ctx, deps);
    await waitFor(() => moveRunSnapshot().phase === 'done', 'swap settled');
    assert.equal(checks, 2);
    assert.equal(withdrawals, 0);
    assert.deepEqual(inputs, ['2000000']);
  });

  it('quarantines ownerless boundaries and failures instead of signing for a different wallet', async () => {
    const legacy = { ...interrupted(), solanaOwner: undefined, completed: 1, runningStep: null };
    disk.set(RUNS_STORE, JSON.stringify([legacy, { ...legacy, id: 'failure', failedAt: 1 }]));
    let calls = 0;
    const deps = { depositToPhoenix: async () => { calls++; return { signature: 'wrong' }; } };
    await ensureMoveRunsLoaded(context(), deps);
    await retryMoveRun(context(), deps);
    assert.equal(moveRunSnapshot().run, null);
    assert.equal(calls, 0);
    assert.equal(JSON.parse(disk.get(RUNS_STORE)!).length, 2);
  });

  it('legacy final deposits are visible only to the proven Solana fee payer', async () => {
    const legacy = interrupted();
    delete legacy.solanaOwner;
    legacy.steps = [{ kind: 'deposit', app: 'polymarket', name: 'Deposit' }];
    disk.set(RUNS_STORE, JSON.stringify([legacy]));
    const wallet = context();
    wallet.connection.getParsedTransaction = async () => ({
      meta: { err: null }, transaction: { signatures: ['sig'],
        message: { accountKeys: [{ signer: true, pubkey: { toBase58: () => 'W' } }] } },
    } as never);
    await ensureMoveRunsLoaded({ ...wallet, solanaAddress: 'other' });
    assert.equal(moveRunSnapshot().run, null);
    await ensureMoveRunsLoaded(wallet);
    assert.equal(moveRunSnapshot().run?.solanaOwner, 'W');
    assert.equal(moveRunSnapshot().run?.unknownAt, 0);
  });

  it('keyless Polymarket deposits offer dismissal without polling or sending', async () => {
    const run = interrupted();
    run.steps = [{ kind: 'deposit', app: 'polymarket', name: 'Deposit' }];
    run.stepResults = [''];
    disk.set(RUNS_STORE, JSON.stringify([run]));
    await ensureMoveRunsLoaded(context());
    await retryMoveRun(context(), { checkPolymarketDeposit: async () => assert.fail('cannot correlate') });
    assert.equal(moveRunSnapshot().run?.nothingToCheck, true);
    await dismissMoveRun();
    assert.equal(moveRunSnapshot().run, null);
  });

  it('an unknown swap with no saved baseline never spends the original SOL amount as USDC', async () => {
    disk.set(RUNS_STORE, JSON.stringify([interrupted()]));
    const wallet = context();
    wallet.connection.getSignatureStatuses = async () => ({
      context: { slot: 1 }, value: [{ slot: 1, confirmations: 1, confirmationStatus: 'confirmed', err: null }],
    });
    await ensureMoveRunsLoaded(wallet);
    await retryMoveRun(wallet);
    await waitFor(() => !!moveRunSnapshot().run?.needsOutputReview, 'review without output proof');
    assert.equal(moveRunSnapshot().run?.completed, 1);
  });

  it('a restored swap spends only its transaction output despite an unrelated credit', async () => {
    const ctx = context();
    ctx.connection.getParsedTransaction = async signature => usdcReceipt(signature, 47);
    ctx.connection.getSignatureStatuses = async () => ({
      context: { slot: 1 }, value: [{ slot: 1, confirmations: 1, confirmationStatus: 'confirmed', err: null }],
    });
    const amounts: number[] = [];
    const deps: MoveRunDependencies = {
      runSwapStep: async () => { throw new MoveStepUnknown('sig'); },
      depositToPhoenix: async input => { amounts.push(input.amountUi); return { signature: 'deposit' }; },
    };
    await startMoveRunFromPanel(planOf(interrupted().steps), QUOTE as never, solPlace, phoenixPlace, 2, ctx, deps);
    await waitFor(() => moveRunSnapshot().phase === 'failed', 'swap unknown');
    resetMoveRunStateForTests();
    await ensureMoveRunsLoaded(ctx, deps);
    assert.deepEqual(amounts, []);
    balances.set(USDC_MINT, 247); // 47 from swap, 100 unrelated
    await retryMoveRun(ctx, deps);
    await waitFor(() => moveRunSnapshot().phase === 'done', 'deposit done');
    assert.deepEqual(amounts, [47]);
  });

  it('a saved boundary with mismatched transaction, owner or mint pauses without signing', async () => {
    for (const receipt of [usdcReceipt('other', 5), usdcReceipt('sig', 5, 'other'), usdcReceipt('sig', 5, 'W', 'wrong')]) {
      resetMoveRunStateForTests();
      const ctx = context();
      ctx.connection.getParsedTransaction = async () => receipt;
      const saved = { ...interrupted(), completed: 1, runningStep: null, heldAmountUi: 247, heldSymbol: 'USDC' };
      disk.set(RUNS_STORE, JSON.stringify([saved]));
      let calls = 0;
      const deps: MoveRunDependencies = { depositToPhoenix: async () => { calls++; return { signature: 'unsafe' }; } };
      await ensureMoveRunsLoaded(ctx, deps);
      await waitFor(() => moveRunSnapshot().phase === 'failed', 'review');
      assert.equal(moveRunSnapshot().run?.needsOutputReview, true);
      await retryMoveRun(ctx, deps);
      assert.equal(calls, 0);
      await dismissMoveRun();
      assert.equal(moveRunSnapshot().run, null);
    }
  });

  it('hides a busy snapshot on wallet switch and loads the new owner once settled', async () => {
    const other = { ...context(), solanaAddress: 'other' };
    const run = { ...interrupted(), solanaOwner: 'other' };
    disk.set(RUNS_STORE, JSON.stringify([run]));
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    await startMoveRunFromPanel(planOf(interrupted().steps), QUOTE as never, solPlace, phoenixPlace, 2, context(), {
      runSwapStep: async () => { await gate; throw new MoveStepUnknown('waiting'); },
    });
    await waitFor(() => !!moveRunSnapshot().run?.arrivalBaseline, 'swap in flight');
    await ensureMoveRunsLoaded(other);
    assert.equal(snapshotForWallet(moveRunSnapshot(), 'other').run, null);
    finish();
    await waitFor(() => moveRunSnapshot().run?.solanaOwner === 'other', 'other owner loaded');
    assert.equal(moveRunSnapshot().run?.id, run.id);
  });

  it('stops a saved inbound run at its last confirmed location before prompting', async () => {
    const savedRun: MoveRun = {
      solanaOwner: 'W', id: 'retired', createdAt: 900, from: polyPlace, to: pacPlace, amountUi: 50,
      steps: [
        { kind: 'withdraw', app: 'polymarket', name: 'Withdraw' },
        { kind: 'deposit', app: 'pacifica', name: 'Deposit' },
      ],
      completed: 1, runningStep: null, failedAt: null, unknownAt: null, cancelledAt: null,
      stepResults: ['tx1', ''], heldAmountUi: 50, heldSymbol: 'USDC',
    };
    disk.set(RUNS_STORE, JSON.stringify([savedRun]));
    await ensureMoveRunsLoaded(context(), { depositToPacifica: async () => assert.fail('unexpected deposit') });
    await waitFor(() => moveRunSnapshot().phase === 'failed', 'blocked');
    const run = moveRunSnapshot().run!;
    assert.match(moveRunErrorLine(run), /exit only/);
    assert.equal(run.completed, 1);
    assert.deepEqual(run.stepResults, ['tx1', '']);
  });

  it('opens a run killed while step 2 was in flight as checking, and never sends the step again', async () => {
    const killed: MoveRun = {
      solanaOwner: 'W', id: 'run-1',
      createdAt: 900,
      from: polyPlace,
      to: pacPlace,
      amountUi: 50,
      steps: [
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'pacifica', name: 'Depositing to Pacifica' },
      ],
      completed: 1,
      runningStep: 1,
      failedAt: null,
      unknownAt: null,
      cancelledAt: null,
      stepResults: ['tx1', ''],
      heldAmountUi: 50,
      heldSymbol: 'USDC',
    };
    disk.set(RUNS_STORE, JSON.stringify([killed]));
    const depositCalls: unknown[] = [];
    const deps: MoveRunDependencies = {
      depositToPacifica: async (input) => {
        depositCalls.push(input);
        return { signature: 'sig2' };
      },
    };
    // No load override: the production loadMoveRuns mapping runs over the disk.
    await ensureMoveRunsLoaded(context(), deps);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.equal(run.id, 'run-1');
    // The production mapping marks the in-flight step unknown (never re-run).
    assert.equal(run.unknownAt, 1);
    assert.equal(depositCalls.length, 0);

    // The tap runs only the status check; with no recorded signature the
    // record stays unknown and the leg stays untouched.
    assert.equal(run.stepResults[1], '');
    await retryMoveRun(context(), deps);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(depositCalls.length, 0);
    assert.equal(moveRunSnapshot().run?.unknownAt, 1);
  });

  it('adopts a failed run in its failed state and does not resume it', async () => {
    const failed: MoveRun = {
      solanaOwner: 'W', id: 'run-2',
      createdAt: 900,
      from: polyPlace,
      to: phoenixPlace,
      amountUi: 50,
      steps: [
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ],
      completed: 1,
      runningStep: null,
      failedAt: 1,
      failedMessage: 'Deposit failed',
      unknownAt: null,
      cancelledAt: null,
      stepResults: ['tx1', ''],
      heldAmountUi: 50,
      heldSymbol: 'USDC',
    };
    disk.set(RUNS_STORE, JSON.stringify([failed]));
    const deps: MoveRunDependencies = {
      depositToPhoenix: async () => {
        throw new Error('the leg must not run on its own after a reload');
      },
    };
    await ensureMoveRunsLoaded(context(), deps);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.equal(run.failedAt, 1);
    // The reopened run shows the leg's message, not the generic fallback.
    assert.equal(moveRunErrorLine(run), 'Deposit failed');
  });

  for (const outcome of ['failedAt', 'cancelledAt'] as const) {
    it(`restores ${outcome} after a withdrawal as paused and dismisses only the displayed run`, async () => {
      for (const runningStep of [1, null]) {
        resetMoveRunStateForTests();
        const run: MoveRun = {
          ...interrupted(), from: polyPlace, to: solPlace, amountUi: 10, completed: 1,
          steps: [
            { kind: 'withdraw', app: 'polymarket', name: 'Withdraw' },
            { kind: 'swap', fromSymbol: 'USDC', toSymbol: 'SOL', name: 'Swap' },
          ],
          stepResults: ['tx', ''], heldAmountUi: 9.9, heldSymbol: 'USDC', runningStep,
          [outcome]: 1, failedMessage: outcome === 'failedAt' ? 'Swap failed' : undefined,
        };
        const other = { ...run, solanaOwner: 'B', id: 'other' };
        disk.set(RUNS_STORE, JSON.stringify([run, other]));
        const wallet = context(async () => assert.fail('unexpected balance read'));
        await ensureMoveRunsLoaded(wallet);
        const snapshot = moveRunSnapshot();
        assert.equal(snapshot.phase, 'failed');
        assert.ok(snapshot.run);
        assert.equal(snapshot.run[outcome], 1);
        assert.deepEqual(snapshot.run.stepResults, ['tx', '']);
        assert.deepEqual(moneyLocation(snapshot.run), { where: 'your Solana wallet', amountUi: 9.9, symbol: 'USDC' });
        assert.match(moveRunErrorLine(snapshot.run), outcome === 'failedAt' ? /Swap failed/ : /cancelled/);
        await Promise.all([dismissMoveRun(), dismissMoveRun()]);
        assert.equal(moveRunSnapshot().refreshTick, 1);
        assert.equal(moveRunSnapshot().phase, 'ready');
        assert.deepEqual(JSON.parse(disk.get(RUNS_STORE)!), [JSON.parse(JSON.stringify(other))]);
        resetMoveRunStateForTests();
        await ensureMoveRunsLoaded(wallet);
        assert.equal(moveRunSnapshot().run, null);
      }
    });
  }

  it('retries only the deposit using the verified USDC delta or retains output review through reload', async () => {
    for (const matches of [true, false]) {
      resetMoveRunStateForTests();
      const run = interrupted();
      run.to = polyPlace;
      run.steps[1] = { kind: 'deposit', app: 'polymarket', name: 'Deposit' };
      Object.assign(run, { completed: 1, runningStep: 1, failedAt: 1, heldAmountUi: 44, heldSymbol: 'USDC' });
      disk.set(RUNS_STORE, JSON.stringify([run]));
      const wallet = context(async () => new Map([[USDC_MINT, 999]]));
      wallet.connection.getParsedTransaction = async () => usdcReceipt(matches ? 'sig' : 'wrong', 4.125);
      const amounts: string[] = [];
      const deps: MoveRunDependencies = {
        runSwapStep: async () => assert.fail('must not repeat the swap'),
        depositSolanaToPolymarket: async input => {
          amounts.push(input.amountAtomic);
          return { signature: 'settled' };
        },
      };
      await ensureMoveRunsLoaded(wallet, deps);
      await Promise.all([retryMoveRun(wallet, deps), retryMoveRun(wallet, deps)]);
      await waitFor(() => moveRunSnapshot().phase === (matches ? 'done' : 'failed'), 'receipt decision');
      assert.deepEqual(amounts, matches ? ['4125000'] : []);
      if (matches) {
        await ensureMoveRunsLoaded(wallet, deps);
        await dismissMoveRun();
        assert.equal(moveRunSnapshot().phase, 'ready');
      } else {
        resetMoveRunStateForTests();
        await ensureMoveRunsLoaded(wallet, deps);
        assert.equal(moveRunSnapshot().run?.needsOutputReview, true);
        assert.equal(moveRunSnapshot().run?.unknownAt, null);
        await retryMoveRun(wallet, deps);
        await dismissMoveRun();
        assert.equal(moveRunSnapshot().run, null);
        assert.deepEqual(amounts, []);
      }
    }
  });
});

describe('real balance reads (#1059)', () => {
  it('deposits what the withdraw landed and checks the Polymarket deposit against the real balance', async () => {
    // The wallet reads 10 USDC before the withdraw and 15 after — 5 arrived.
    let reads = 0;
    const readBalances = async (): Promise<Map<string, number>> => {
      reads += 1;
      return new Map([[USDC_MINT, reads === 1 ? 10 : 15]]);
    };
    const depositInputs: { amountAtomic?: string; balanceAtomic?: string }[] = [];
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawFromPhoenix: async () => ({ signature: 'sig-wd' }),
      depositSolanaToPolymarket: async (input) => {
        depositInputs.push(input as { amountAtomic?: string; balanceAtomic?: string });
        return { signature: 'sig-dep' };
      },
      now: () => 12_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'phoenix', name: 'Withdrawing from Phoenix' },
        { kind: 'deposit', app: 'polymarket', name: 'Depositing to Polymarket' },
      ]),
      QUOTE as never,
      phoenixPlace,
      polyPlace,
      5,
      context(readBalances),
      deps,
    );
    await waitFor(() => moveRunSnapshot().phase === 'done', 'both steps settle');
    // The deposit is called with the 5 that arrived, and its balanceAtomic is the wallet's real 15.
    assert.equal(depositInputs.length, 1);
    assert.equal(depositInputs[0].amountAtomic, '5000000');
    assert.equal(depositInputs[0].balanceAtomic, '15000000');
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.deepEqual(moneyLocation(run), { where: 'Polymarket', amountUi: 5, symbol: 'USDC' });
  });

  it('a deposit-only move into Polymarket passes the real wallet balance as balanceAtomic', async () => {
    const depositInputs: { amountAtomic?: string; balanceAtomic?: string }[] = [];
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      depositSolanaToPolymarket: async (input) => {
        depositInputs.push(input as { amountAtomic?: string; balanceAtomic?: string });
        return { signature: 'sig-dep' };
      },
      now: () => 13_000_000,
    };
    const usdcPlace: MovePlace = { kind: 'token', token: { address: USDC_MINT, symbol: 'USDC', name: 'USD Coin', decimals: 6 } };
    await startMoveRunFromPanel(
      planOf([{ kind: 'deposit', app: 'polymarket', name: 'Depositing to Polymarket' }]),
      QUOTE as never,
      usdcPlace,
      polyPlace,
      5,
      context(async () => new Map([[USDC_MINT, 10]])),
      deps,
    );
    await waitFor(() => moveRunSnapshot().phase === 'done', 'the deposit settles');
    // The typed 5 USDC is sent; the deposit's balance check sees the wallet's real 10.
    assert.equal(depositInputs.length, 1);
    assert.equal(depositInputs[0].amountAtomic, '5000000');
    assert.equal(depositInputs[0].balanceAtomic, '10000000');
  });

  it('a failed read before the first step fails the run with the copy, and nothing is signed', async () => {
    let withdrawCalls = 0;
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawPolymarketToSolana: async () => {
        withdrawCalls += 1;
        return { transactionId: 'tx1' };
      },
      now: () => 14_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      QUOTE as never,
      polyPlace,
      phoenixPlace,
      50,
      context(async () => {
        throw new Error('balance API down');
      }),
      deps,
    );
    await waitFor(() => moveRunSnapshot().phase === 'failed', 'the run fails on the read');
    const snapshot = moveRunSnapshot();
    assert.ok(snapshot.run);
    assert.equal(snapshot.error, BALANCE_READ_FAILED);
    assert.equal(moveRunErrorLine(snapshot.run), BALANCE_READ_FAILED);
    assert.equal(snapshot.run.failedAt, 0);
    assert.equal(saved.get(snapshot.run.id)?.failedMessage, BALANCE_READ_FAILED);
    assert.equal(withdrawCalls, 0);
  });

  it('a withdraw confirmed but the arrival read failing leaves Checking, and Retry runs the check only', async () => {
    let reads = 0;
    const readBalances = async (): Promise<Map<string, number>> => {
      reads += 1;
      if (reads === 1) return new Map([[USDC_MINT, 100]]);
      throw new Error('balance API down');
    };
    let withdrawCalls = 0;
    let depositCalls = 0;
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawPolymarketToSolana: async () => {
        withdrawCalls += 1;
        return { transactionId: 'tx1' };
      },
      depositToPhoenix: async () => {
        depositCalls += 1;
        return { signature: 'sig2' };
      },
      checkPolymarketWithdrawal: async () => 'confirmed',
      now: () => 15_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      QUOTE as never,
      polyPlace,
      phoenixPlace,
      50,
      context(readBalances),
      deps,
    );
    await waitFor(() => moveRunSnapshot().run?.unknownAt != null, 'the withdraw goes unknown');
    const snapshot = moveRunSnapshot();
    assert.ok(snapshot.run);
    assert.equal(snapshot.run.unknownAt, 0);
    assert.equal(snapshot.error, null); // Checking, not Failed
    assert.equal(snapshot.run.failedMessage, undefined);
    assert.equal(withdrawCalls, 1);

    // The relayer ID proves the withdrawal but cannot attribute a Solana
    // wallet credit. Never spend that credit on the next leg automatically.
    await retryMoveRun(context(async () => new Map([[USDC_MINT, 250]])), deps);
    await waitFor(() => !!moveRunSnapshot().run?.needsOutputReview, 'review the credit');
    assert.equal(withdrawCalls, 1);
    assert.equal(depositCalls, 0);
    await dismissMoveRun(deps);
    assert.equal(moveRunSnapshot().run, null);
  });

  it('a confirmed withdraw whose wallet shows nothing arrived stays Checking', async () => {
    let withdrawCalls = 0;
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawFromPhoenix: async () => {
        withdrawCalls += 1;
        return { signature: 'sig-wd' };
      },
      now: () => 16_000_000,
    };
    // The read never sees the payout land: 100 before, 100 after.
    await startMoveRunFromPanel(
      planOf([{ kind: 'withdraw', app: 'phoenix', name: 'Withdrawing from Phoenix' }]),
      QUOTE as never,
      phoenixPlace,
      polyPlace,
      50,
      context(),
      deps,
    );
    await waitFor(() => moveRunSnapshot().run?.unknownAt != null, 'the withdraw goes unknown');
    const snapshot = moveRunSnapshot();
    assert.ok(snapshot.run);
    assert.equal(snapshot.run.unknownAt, 0);
    assert.equal(snapshot.error, null); // Checking, not Failed
    assert.equal(snapshot.run.stepResults[0], 'sig-wd');

    // Retry: the tap re-checks (one signature status read) and the flat wallet keeps it checking.
    const checkContext: MoveRunContext = {
      ...context(),
      connection: {
        getSignatureStatuses: async (signatures: string[]) => ({
          value: signatures.map(() => ({ err: null, confirmationStatus: 'confirmed' })),
        }),
      } as unknown as Connection,
    };
    await retryMoveRun(checkContext, deps);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(withdrawCalls, 1);
    assert.equal(moveRunSnapshot().run?.unknownAt, 0);
  });
});

describe('the check tap reads signature statuses (#1060)', () => {
  it('a status with err set fails the run, and Retry may run that leg — the chain said it reverted', async () => {
    let statusCalls = 0;
    const checkContext: MoveRunContext = {
      ...context(),
      connection: {
        getSignatureStatuses: async () => {
          statusCalls += 1;
          return { value: [{ err: { InstructionError: [0, 'Custom'] }, confirmationStatus: 'finalized' }] };
        },
      } as unknown as Connection,
    };
    let swapCalls = 0;
    let depositCalls = 0;
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      runSwapStep: async () => {
        swapCalls += 1;
        if (swapCalls === 1) throw new MoveStepUnknown('sig-revert');
        return { signature: 'sig-swap-2', outputAmountAtomic: '48500000' };
      },
      depositToPhoenix: async () => {
        depositCalls += 1;
        return { signature: 'sig2' };
      },
      now: () => 17_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'swap', fromSymbol: 'SOL', toSymbol: 'USDC', name: 'Swapping SOL → USDC' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      QUOTE as never,
      solPlace,
      phoenixPlace,
      50,
      checkContext,
      deps,
    );
    await waitFor(() => moveRunSnapshot().run?.unknownAt != null, 'the swap goes unknown');
    await retryMoveRun(checkContext, deps);
    await waitFor(() => moveRunSnapshot().phase === 'failed', 'the reverted status fails the run');
    const snapshot = moveRunSnapshot();
    assert.ok(snapshot.run);
    assert.equal(snapshot.run.unknownAt, null);
    assert.equal(snapshot.run.failedAt, 0);
    // The check's failed copy, not the leg's: the money is where the record says.
    assert.equal(moveRunErrorLine(snapshot.run), 'The step failed. Your money is where the record says.');
    assert.equal(statusCalls, 1);
    assert.equal(swapCalls, 1); // the first tap never re-ran the leg
    assert.equal(depositCalls, 0);

    // Retry: the chain reported the revert, so re-running the leg is safe.
    await retryMoveRun(checkContext, deps);
    await waitFor(() => moveRunSnapshot().phase === 'done', 'the retry settles');
    assert.equal(swapCalls, 2);
    assert.equal(depositCalls, 1);
  });

  it('a missing external wallet receipt stays check-only across restart until confirmed', async () => {
    const wallet = context();
    let reads = 0;
    let prompts = 0;
    wallet.signAndSendTransaction = async () => { prompts++; return 'external-signature'; };
    wallet.connection.getSignatureStatuses = async signatures => {
      assert.deepEqual(signatures, ['external-signature']);
      return { context: { slot: 1 }, value: [++reads === 1 ? null :
        { slot: 1, confirmations: 1, confirmationStatus: 'confirmed', err: null }] };
    };
    const deps: MoveRunDependencies = {
      depositToPhoenix: async input => {
        await input.wallet.signAndSendTransaction({} as never);
        throw new MoveStepUnknown('external-signature');
      },
    };
    const plan = planOf([{ kind: 'deposit', app: 'phoenix', name: 'Phoenix' }]);
    await startMoveRunFromPanel(plan, QUOTE as never, solPlace, phoenixPlace, 5, wallet, deps);
    await waitFor(() => moveRunSnapshot().phase === 'failed', 'unknown receipt');
    await retryMoveRun(wallet, deps);
    assert.equal(moveRunSnapshot().run?.nothingToCheck, undefined);
    await dismissMoveRun();
    assert.equal(moveRunSnapshot().run?.unknownAt, 0);
    assert.equal(await startMoveRunFromPanel(plan, QUOTE as never, solPlace, phoenixPlace, 5, wallet, deps), false);
    const saved = JSON.parse(disk.get(RUNS_STORE)!);
    saved[0].nothingToCheck = true; // stale flag written by a previous version
    disk.set(RUNS_STORE, JSON.stringify(saved));
    resetMoveRunStateForTests();
    await ensureMoveRunsLoaded(wallet, deps);
    assert.equal(moveRunSnapshot().run?.nothingToCheck, undefined);
    await dismissMoveRun();
    await retryMoveRun(wallet, deps);
    assert.equal(moveRunSnapshot().phase, 'done');
    assert.equal(prompts, 1);
    assert.equal(reads, 2);
  });

  it('a missing status and a failing status read keep Checking, and nothing was ever sent again', async () => {
    let reads = 0;
    // First tap: the signature has no status yet (`value[0] === null`).
    // Second tap: the status read itself fails. Both keep the checking state.
    const checkContext: MoveRunContext = {
      ...context(),
      connection: {
        getSignatureStatuses: async () => {
          reads += 1;
          if (reads === 2) throw new Error('RPC is down');
          return { value: [null] };
        },
      } as unknown as Connection,
    };
    let swapCalls = 0;
    let depositCalls = 0;
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      runSwapStep: async () => {
        swapCalls += 1;
        throw new MoveStepUnknown('sig-hang');
      },
      depositToPhoenix: async () => {
        depositCalls += 1;
        return { signature: 'sig2' };
      },
      now: () => 18_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'swap', fromSymbol: 'SOL', toSymbol: 'USDC', name: 'Swapping SOL → USDC' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      QUOTE as never,
      solPlace,
      phoenixPlace,
      50,
      checkContext,
      deps,
    );
    await waitFor(() => moveRunSnapshot().run?.unknownAt != null, 'the swap goes unknown');

    await retryMoveRun(checkContext, deps);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(swapCalls, 1);
    assert.equal(depositCalls, 0);
    assert.equal(moveRunSnapshot().run?.unknownAt, 0);
    assert.equal(moveRunSnapshot().error, null); // Checking, not Failed
    assert.equal(reads, 1);
    assert.equal(moveRunSnapshot().run?.nothingToCheck, undefined);
    await dismissMoveRun(deps);
    assert.equal(moveRunSnapshot().run?.unknownAt, 0);

    await retryMoveRun(checkContext, deps);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(swapCalls, 1); // a failing read is still checking, never a resend
    assert.equal(depositCalls, 0);
    assert.equal(moveRunSnapshot().run?.unknownAt, 0);
    assert.equal(reads, 2);
  });
});

describe('nothing to check and Dismiss (#1060)', () => {
  it('a reopened run whose step has no key flips to nothingToCheck on the tap, and Dismiss clears it', async () => {
    const killed: MoveRun = {
      solanaOwner: 'W', id: 'run-dead',
      createdAt: 900,
      from: polyPlace,
      to: phoenixPlace,
      amountUi: 50,
      steps: [{ kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' }],
      completed: 0,
      runningStep: 0,
      failedAt: null,
      unknownAt: null,
      cancelledAt: null,
      stepResults: [''],
      heldAmountUi: 50,
      heldSymbol: 'USDC',
    };
    disk.set(RUNS_STORE, JSON.stringify([killed]));
    let depositCalls = 0;
    const deps: MoveRunDependencies = {
      depositToPhoenix: async () => {
        depositCalls += 1;
        throw new Error('a key-less step is never re-run');
      },
    };
    await ensureMoveRunsLoaded(context(), deps);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const adopted = moveRunSnapshot().run;
    assert.ok(adopted);
    assert.equal(adopted.unknownAt, 0);
    assert.equal(adopted.nothingToCheck, undefined); // nothing to reveal before the tap
    assert.equal(moveRunSnapshot().phase, 'running');

    // The tap: no key any check could use — the dead end is revealed and saved.
    await retryMoveRun(context(), deps);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const flipped = moveRunSnapshot().run;
    assert.ok(flipped);
    assert.equal(flipped.nothingToCheck, true);
    assert.equal(flipped.unknownAt, 0);
    assert.equal(depositCalls, 0);
    const onDisk = JSON.parse(disk.get(RUNS_STORE) ?? '[]') as MoveRun[];
    assert.equal(onDisk[0]?.nothingToCheck, true);

    // Dismiss: panel ready, the record gone from storage, a new move can start.
    const tickBefore = moveRunSnapshot().refreshTick;
    await dismissMoveRun();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(moveRunSnapshot().run, null);
    assert.equal(moveRunSnapshot().phase, 'ready');
    assert.deepEqual(JSON.parse(disk.get(RUNS_STORE) ?? '[]'), []);
    assert.equal(moveRunSnapshot().refreshTick, tickBefore + 1);
    assert.equal(
      await startMoveRunFromPanel(
        planOf([{ kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' }]),
        QUOTE as never,
        polyPlace,
        phoenixPlace,
        50,
        context(),
        { depositToPhoenix: async () => ({ signature: 'sig2' }) },
      ),
      true,
    );
  });

  it('a failed run dismisses: ready, the record gone, nothing was signed', async () => {
    let withdrawCalls = 0;
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawPolymarketToSolana: async () => {
        withdrawCalls += 1;
        throw new MoveStepFailed('withdraw', 'Deposit failed');
      },
      now: () => 19_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      QUOTE as never,
      polyPlace,
      phoenixPlace,
      50,
      context(),
      deps,
    );
    await waitFor(() => moveRunSnapshot().phase === 'failed', 'the withdraw fails');
    const failingRun = moveRunSnapshot().run;
    assert.ok(failingRun);
    assert.equal(saved.get(failingRun.id)?.failedAt, 0);

    await dismissMoveRun(storageDeps());
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(moveRunSnapshot().run, null);
    assert.equal(moveRunSnapshot().phase, 'ready');
    assert.equal(saved.size, 0);
    assert.equal(withdrawCalls, 1); // dismiss never signs or sends
  });

  it('a stopped run dismisses the same way', async () => {
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawPolymarketToSolana: async () => {
        balances.set(USDC_MINT, 150);
        return { transactionId: 'tx1' };
      },
      depositToPhoenix: async () => {
        throw new MoveStepCancelled();
      },
      now: () => 20_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      QUOTE as never,
      polyPlace,
      phoenixPlace,
      50,
      context(),
      deps,
    );
    await waitFor(() => moveRunSnapshot().run?.cancelledAt != null, 'the deposit stops the run');
    await dismissMoveRun(storageDeps());
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(moveRunSnapshot().run, null);
    assert.equal(moveRunSnapshot().phase, 'ready');
    assert.equal(saved.size, 0);
  });

  it('a Pacifica withdrawal timeout is not nothing to check: the tap runs its balance check', async () => {
    let withdrawCalls = 0;
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawFromPacifica: async () => {
        withdrawCalls += 1;
        throw new MoveStepUnknown(''); // the leg's timeout, no signature exists
      },
      now: () => 21_000_000,
    };
    await startMoveRunFromPanel(
      planOf([{ kind: 'withdraw', app: 'pacifica', name: 'Withdrawing from Pacifica' }]),
      QUOTE as never,
      pacPlace,
      polyPlace,
      50,
      context(),
      deps,
    );
    await waitFor(() => moveRunSnapshot().run?.unknownAt != null, 'the withdrawal goes unknown');
    assert.equal(moveRunSnapshot().run?.nothingToCheck, undefined);

    // The tap reads the wallet's USDC: baseline 100, payout landed 149 (≥ 50 − 1).
    balances.set(USDC_MINT, 110);
    await retryMoveRun(context(), deps);
    assert.equal(moveRunSnapshot().run?.unknownAt, 0);
    balances.set(USDC_MINT, 149);
    await retryMoveRun({ ...context(), solanaAddress: 'another-owner' }, deps);
    assert.equal(moveRunSnapshot().run?.unknownAt, 0);
    await retryMoveRun(context(), deps);
    await waitFor(() => moveRunSnapshot().phase === 'done', 'the balance check settles the run');
    assert.equal(withdrawCalls, 1); // never withdrawn twice
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.equal(run.nothingToCheck, undefined);
    // The withdraw landed in the Solana wallet: that is where the money is.
    assert.deepEqual(moneyLocation(run), { where: 'your Solana wallet', amountUi: 49, symbol: 'USDC' });
  });
});

describe('the Privy fallback send and the signer gap (#1061)', () => {
  /** A Privy session: signTransaction signs locally, no signAndSend, sends go over sendRawTransaction. */
  function privyContext(): { context: MoveRunContext; signed: unknown[]; sent: Uint8Array[] } {
    const signed: unknown[] = [];
    const sent: Uint8Array[] = [];
    const ctx: MoveRunContext = {
      ...context(),
      signAndSendTransaction: null,
      signTransaction: async (transaction: unknown) => {
        signed.push(transaction);
        return {
          signature: new Uint8Array(64),
          serialize: () => new Uint8Array([9]),
        } as unknown;
      },
      connection: {
        sendRawTransaction: async (raw: Uint8Array) => {
          sent.push(new Uint8Array(raw));
          return '1'.repeat(64);
        },
        getSignatureStatuses: async (signatures: string[]) => ({
          value: signatures.map((signature) => ({ err: null, confirmationStatus: 'confirmed', slot: 1, confirmations: 1 })),
        }),
        confirmTransaction: async () => {
          throw new Error('confirm failed');
        },
      } as unknown as Connection,
    };
    return { context: ctx, signed, sent };
  }

  /** The gated signer the store hands a perps leg; throws when the fallback was not built. */
  function gatedSend(call: unknown): (transaction: unknown) => Promise<string> {
    const wallet = (call as { wallet?: { signAndSendTransaction?: (transaction: unknown) => Promise<string> } }).wallet;
    if (!wallet?.signAndSendTransaction) throw new MoveStepFailed('deposit', 'the built send was not handed to the leg');
    return wallet.signAndSendTransaction;
  }

  it('moveSignerGap names the first step the wallet cannot sign', () => {
    const full = { signTransaction: true, signAndSendTransaction: true, signMessage: true, polymarketClient: true };
    const swap: MoveStep = { kind: 'swap', fromSymbol: 'SOL', toSymbol: 'USDC', name: 'Swapping SOL → USDC' };
    const polyDeposit: MoveStep = { kind: 'deposit', app: 'polymarket', name: 'Depositing to Polymarket' };
    const phoenixDeposit: MoveStep = { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' };
    const pacDeposit: MoveStep = { kind: 'deposit', app: 'pacifica', name: 'Depositing to Pacifica' };
    const phoenixWithdraw: MoveStep = { kind: 'withdraw', app: 'phoenix', name: 'Withdrawing from Phoenix' };
    const pacWithdraw: MoveStep = { kind: 'withdraw', app: 'pacifica', name: 'Withdrawing from Pacifica' };
    const polyWithdraw: MoveStep = { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' };

    assert.equal(moveSignerGap(planOf([polyWithdraw, swap, phoenixDeposit]), full), null);
    // A swap needs a local signer even with the send signer present.
    assert.equal(moveSignerGap(planOf([swap]), { ...full, signTransaction: false }), swap);
    // The Polymarket deposit needs the local signer, the withdraw the client.
    assert.equal(moveSignerGap(planOf([polyDeposit]), { ...full, signTransaction: false }), polyDeposit);
    assert.equal(moveSignerGap(planOf([polyWithdraw]), { ...full, polymarketClient: false }), polyWithdraw);
    // The Phoenix and Pacifica sends accept either signer.
    assert.equal(moveSignerGap(planOf([phoenixWithdraw]), { ...full, signTransaction: false, signAndSendTransaction: false }), phoenixWithdraw);
    assert.equal(moveSignerGap(planOf([phoenixDeposit, pacDeposit]), { ...full, signAndSendTransaction: false }), null);
    // The Pacifica withdraw needs the message signer.
    assert.equal(moveSignerGap(planOf([pacWithdraw]), { ...full, signMessage: false }), pacWithdraw);
    // A rejecting plan has no steps to check.
    assert.equal(
      moveSignerGap({ ok: false as const, reason: { line: 'Enter an amount', strong: '' } }, { ...full, signTransaction: false }),
      null,
    );
  });

  it('Solana USDC → Phoenix: the deposit signs locally, sends raw, and reaches done', async () => {
    const { context: privy, signed, sent } = privyContext();
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      depositToPhoenix: async (input) => {
        return { signature: await gatedSend(input)({ tx: 'phoenix-deposit' }) };
      },
      now: () => 22_000_000,
    };
    await startMoveRunFromPanel(
      planOf([{ kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' }]),
      QUOTE as never,
      solPlace,
      phoenixPlace,
      50,
      privy,
      deps,
    );
    await waitFor(() => moveRunSnapshot().phase === 'done', 'the Privy deposit settles');
    assert.equal(signed.length, 1);
    assert.deepEqual(Array.from(sent[0] ?? []), [9]); // the serialized bytes, not a signed call
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.equal(run.stepResults[0], '1'.repeat(64));
    assert.deepEqual(moneyLocation(run), { where: 'Phoenix', amountUi: 50, symbol: 'USDC' });
  });

  it('Phoenix → Solana USDC: the withdraw signs locally, sends raw, and counts its arrival', async () => {
    const { context: privy, signed, sent } = privyContext();
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      withdrawFromPhoenix: async (input) => {
        const signature = await gatedSend(input)({ tx: 'phoenix-withdraw' });
        balances.set(USDC_MINT, 150); // the withdraw landed its 50 USDC
        return { signature };
      },
      now: () => 23_000_000,
    };
    await startMoveRunFromPanel(
      planOf([{ kind: 'withdraw', app: 'phoenix', name: 'Withdrawing from Phoenix' }]),
      QUOTE as never,
      phoenixPlace,
      solPlace,
      50,
      privy,
      deps,
    );
    await waitFor(() => moveRunSnapshot().phase === 'done', 'the Privy withdraw settles');
    assert.equal(signed.length, 1);
    assert.equal(sent.length, 1);
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.deepEqual(moneyLocation(run), { where: 'your Solana wallet', amountUi: 50, symbol: 'USDC' });
  });

  it('Solana USDC → Phoenix: the deposit also rides the built send', async () => {
    const { context: privy, signed, sent } = privyContext();
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      depositToPhoenix: async (input) => {
        return { signature: await gatedSend(input)({ tx: 'phoenix-deposit' }) };
      },
      now: () => 24_000_000,
    };
    await startMoveRunFromPanel(
      planOf([{ kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' }]),
      QUOTE as never,
      solPlace,
      phoenixPlace,
      50,
      privy,
      deps,
    );
    await waitFor(() => moveRunSnapshot().phase === 'done', 'the Privy Phoenix deposit settles');
    assert.equal(signed.length, 1);
    assert.equal(sent.length, 1);
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.equal(run.stepResults[0], '1'.repeat(64));
    assert.deepEqual(moneyLocation(run), { where: 'Phoenix', amountUi: 50, symbol: 'USDC' });
  });

  it('a signed but absent Phoenix transaction needs two more empty reads after its own expiry', async () => {
    const { context: privy, signed } = privyContext();
    privy.signTransaction = async transaction => {
      signed.push(transaction);
      return { recentBlockhash: 'original', signature: new Uint8Array(64), serialize: () => new Uint8Array([9]) };
    };
    let snapshot = '';
    privy.connection.sendRawTransaction = async () => {
      snapshot = disk.get(RUNS_STORE)!;
      throw Error('interrupted');
    };
    let reads = 0;
    privy.connection.getBlockHeight = async () => 200;
    privy.connection.getSignatureStatuses = async () => {
      reads++;
      return { context: { slot: 1 }, value: [null] };
    };
    const deps: MoveRunDependencies = {
      depositToPhoenix: async input => ({ signature: await gatedSend(input)({ recentBlockhash: 'original', lastValidBlockHeight: 199 }) }),
    };
    await startMoveRunFromPanel(planOf([{ kind: 'deposit', app: 'phoenix', name: 'Phoenix' }]),
      QUOTE as never, solPlace, phoenixPlace, 50, privy, deps);
    await waitFor(() => moveRunSnapshot().phase === 'failed', 'unknown');
    assert.equal(JSON.parse(snapshot)[0].lastValidBlockHeight, 199);
    resetMoveRunStateForTests();
    disk.set(RUNS_STORE, snapshot);
    await ensureMoveRunsLoaded(privy, deps);
    await retryMoveRun(privy, deps);
    assert.equal(moveRunSnapshot().run?.failedAt, 0);
    assert.equal(reads, 3);
    assert.equal(signed.length, 1);
  });

  it('saves the Privy signature before a raw send times out and checks it after restart', async () => {
    const { context: privy, signed } = privyContext();
    let atBroadcast = '';
    privy.connection.sendRawTransaction = async () => {
      atBroadcast = disk.get(RUNS_STORE) ?? '';
      throw Error('lost reply');
    };
    const deps: MoveRunDependencies = {
      depositToPhoenix: async input => ({ signature: await gatedSend(input)({}) }),
    };
    await startMoveRunFromPanel(planOf([{ kind: 'deposit', app: 'phoenix', name: 'Phoenix' }]),
      QUOTE as never, solPlace, phoenixPlace, 50, privy, deps);
    await waitFor(() => moveRunSnapshot().phase === 'failed', 'unknown');
    assert.equal(moveRunSnapshot().run?.unknownAt, 0);
    assert.equal(JSON.parse(atBroadcast)[0].stepResults[0], '1'.repeat(64));
    await dismissMoveRun();
    assert.equal(moveRunSnapshot().run?.unknownAt, 0);
    resetMoveRunStateForTests();
    disk.set(RUNS_STORE, atBroadcast);
    await ensureMoveRunsLoaded({ ...privy, solanaAddress: 'different' }, deps);
    assert.equal(moveRunSnapshot().run, null);
    await ensureMoveRunsLoaded(privy, deps);
    await retryMoveRun(privy, deps);
    assert.equal(moveRunSnapshot().phase, 'done');
    assert.equal(signed.length, 1);
  });

  it('an external wallet timeout with no signature never repeats the wallet call', async () => {
    const wallet = context();
    let prompts = 0;
    wallet.signAndSendTransaction = async () => { prompts++; throw Error('lost reply'); };
    const deps: MoveRunDependencies = {
      depositToPhoenix: async input => ({ signature: await gatedSend(input)({}) }),
    };
    await startMoveRunFromPanel(planOf([{ kind: 'deposit', app: 'phoenix', name: 'Phoenix' }]),
      QUOTE as never, solPlace, phoenixPlace, 50, wallet, deps);
    await waitFor(() => moveRunSnapshot().phase === 'failed', 'unknown');
    await retryMoveRun(wallet, deps);
    assert.equal(moveRunSnapshot().run?.unknownAt, 0);
    assert.equal(moveRunSnapshot().run?.nothingToCheck, true);
    assert.equal(prompts, 1);
  });

  it('a send that returns a signature keeps the #1060 rule: a thrown confirm is Checking', async () => {
    const { context: privy } = privyContext();
    const deps: MoveRunDependencies = {
      ...storageDeps(),
      // The leg's own contract (#1060), reproduced against the built send:
      // once the send returned a signature, a failed confirm is unknown.
      depositToPhoenix: async (input) => {
        const call = input as { wallet?: { signAndSendTransaction?: (transaction: unknown) => Promise<string> }; connection?: { confirmTransaction?: (signature: string) => Promise<unknown> } };
        const signature = await gatedSend(input)({ tx: 'phoenix-deposit' });
        try {
          await call.connection?.confirmTransaction?.(signature);
        } catch {
          throw new MoveStepUnknown(signature);
        }
        return { signature };
      },
      now: () => 25_000_000,
    };
    await startMoveRunFromPanel(
      planOf([{ kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' }]),
      QUOTE as never,
      solPlace,
      phoenixPlace,
      50,
      privy,
      deps,
    );
    await waitFor(() => moveRunSnapshot().run?.unknownAt != null, 'the sent step goes unknown');
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.equal(run.unknownAt, 0);
    assert.equal(run.stepResults[0], '1'.repeat(64)); // what the check tap reads

    // The tap: only the status check runs (one read), never the leg a second time.
    await retryMoveRun(privy, deps);
    await waitFor(() => moveRunSnapshot().phase === 'done', 'the check settles the run');
    assert.equal(moveRunSnapshot().run?.completed, 1);
  });
});
