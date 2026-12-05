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
 * Run: cd apps/hybrid-expo && pnpm exec tsx --test features/wallet/move/move-run.test.ts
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
import { moneyLocation } from './move-plan';
import { MoveStepCancelled, MoveStepFailed, MoveStepUnknown } from './move-errors';

const {
  startMoveRunFromPanel,
  retryMoveRun,
  dismissMoveRun,
  ensureMoveRunsLoaded,
  moveRunSnapshot,
  moveRunErrorLine,
  resetMoveRunStateForTests,
} = require('./move-run-store') as typeof import('./move-run-store');

const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOL_TOKEN = { address: 'So11111111111111111111111111111111111111112', symbol: 'SOL', name: 'Solana', decimals: 9 };

const polyPlace: MovePlace = { kind: 'app', app: 'polymarket' };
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

function context(): MoveRunContext {
  return {
    solanaAddress: 'W',
    connection: {} as unknown as Connection,
    signTransaction: async (transaction: unknown) => transaction,
    signAndSendTransaction: async () => 'sig',
    signMessage: async (message: Uint8Array) => message,
    polymarketClient: { kind: 'client' },
    polymarketDepositWalletAddress: '0xdw',
    readBalances: async () => new Map(balances),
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

describe('the step loop (Polymarket → Pacifica 50)', () => {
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
      depositToPacifica: async () => {
        return { signature: 'sig2' };
      },
      readBalances: async () => new Map(balances),
      now: () => 1_000_000 + (ticks += 1),
    };
    const started = await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'pacifica', name: 'Depositing to Pacifica' },
      ]),
      QUOTE as never,
      polyPlace,
      pacPlace,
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
    assert.deepEqual(moneyLocation(run), { where: 'Pacifica', amountUi: 50, symbol: 'USDC' });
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
      depositToPacifica: async (input) => {
        const call = input as { amountUi?: number };
        assert.equal(call.amountUi, 49);
        return { signature: 'sig2' };
      },
      readBalances: async () => new Map(balances),
      now: () => 2_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'pacifica', name: 'Depositing to Pacifica' },
      ]),
      QUOTE as never,
      polyPlace,
      pacPlace,
      50,
      context(),
      deps,
    );
    await waitFor(() => moveRunSnapshot().phase === 'done', 'the run settles');
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.deepEqual(moneyLocation(run), { where: 'Pacifica', amountUi: 49, symbol: 'USDC' });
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
      readBalances: async () => new Map(balances),
      now: () => 3_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'swap', fromSymbol: 'SOL', toSymbol: 'USDC', name: 'Swapping SOL → USDC' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]),
      { ...QUOTE, receiveSymbol: 'USDC' } as never,
      solPlace,
      pacPlace,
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
        return { signature: 'sig-wd' };
      },
      readBalances: async () => new Map(balances),
      now: () => 8_000_000,
    };
    await startMoveRunFromPanel(
      planOf([{ kind: 'withdraw', app: 'phoenix', name: 'Withdrawing from Phoenix' }]),
      QUOTE as never,
      polyPlace,
      pacPlace,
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
        { kind: 'deposit', app: 'pacifica', name: 'Depositing to Pacifica' },
      ]),
      QUOTE as never,
      polyPlace,
      pacPlace,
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
      depositToPacifica: async () => {
        throw new MoveStepCancelled();
      },
      readBalances: async () => new Map(balances),
      now: () => 4_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'pacifica', name: 'Depositing to Pacifica' },
      ]),
      QUOTE as never,
      polyPlace,
      pacPlace,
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
      depositToPacifica: async () => {
        depositCalls += 1;
        if (depositCalls === 1) {
          throw new MoveStepFailed('deposit', 'Pacifica needs at least $1');
        }
        return { signature: 'sig2' };
      },
      readBalances: async () => new Map(balances),
      now: () => 5_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'pacifica', name: 'Depositing to Pacifica' },
      ]),
      QUOTE as never,
      polyPlace,
      pacPlace,
      50,
      context(),
      deps,
    );
    await waitFor(() => moveRunSnapshot().phase === 'failed', 'the deposit fails');
    const { run, error } = moveRunSnapshot();
    assert.ok(run);
    assert.equal(run.failedAt, 1);
    assert.equal(error, 'Pacifica needs at least $1');
    assert.equal(moveRunErrorLine(run), 'Pacifica needs at least $1');
    // The leg's message persists with the failure: a reopened run keeps it.
    assert.equal(saved.get(run.id)?.failedMessage, 'Pacifica needs at least $1');
    assert.equal(saved.get(run.id)?.failedAt, 1);
    const tickOnFail = moveRunSnapshot().refreshTick;
    assert.ok(tickOnFail >= 1);

    await retryMoveRun(context(), deps);
    await waitFor(() => moveRunSnapshot().phase === 'done', 'the retry settles');
    assert.equal(withdrawCalls, 1);
    assert.equal(depositCalls, 2);
  });
});

describe('the unknown step and its check-only tap', () => {
  it('marks the sent-but-unsettled swap unknown, and the tap re-checks without re-running the leg', async () => {
    const swapCalls: unknown[] = [];
    const depositCalls: unknown[] = [];
    const confirmCalls: string[] = [];
    const checkContext: MoveRunContext = {
      ...context(),
      connection: {
        confirmTransaction: async (signature: string) => {
          confirmCalls.push(signature);
          return {};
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
      depositToPacifica: async (input) => {
        depositCalls.push(input);
        return { signature: 'sig2' };
      },
      readBalances: async () => new Map(balances),
      now: () => 6_000_000,
    };
    await startMoveRunFromPanel(
      planOf([
        { kind: 'swap', fromSymbol: 'SOL', toSymbol: 'USDC', name: 'Swapping SOL → USDC' },
        { kind: 'deposit', app: 'pacifica', name: 'Depositing to Pacifica' },
      ]),
      QUOTE as never,
      solPlace,
      pacPlace,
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

    // The tap: only the status check runs (one confirmation wait), and the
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
  it('opens a run killed while step 2 was in flight as checking, and never sends the step again', async () => {
    const killed: MoveRun = {
      id: 'run-1',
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
      id: 'run-2',
      createdAt: 900,
      from: polyPlace,
      to: pacPlace,
      amountUi: 50,
      steps: [
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'pacifica', name: 'Depositing to Pacifica' },
      ],
      completed: 1,
      runningStep: null,
      failedAt: 1,
      failedMessage: 'Pacifica needs at least $1',
      unknownAt: null,
      cancelledAt: null,
      stepResults: ['tx1', ''],
      heldAmountUi: 50,
      heldSymbol: 'USDC',
    };
    disk.set(RUNS_STORE, JSON.stringify([failed]));
    const deps: MoveRunDependencies = {
      depositToPacifica: async () => {
        throw new Error('the leg must not run on its own after a reload');
      },
    };
    await ensureMoveRunsLoaded(context(), deps);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { run } = moveRunSnapshot();
    assert.ok(run);
    assert.equal(run.failedAt, 1);
    // The reopened run shows the leg's message, not the generic fallback.
    assert.equal(moveRunErrorLine(run), 'Pacifica needs at least $1');
  });
});
