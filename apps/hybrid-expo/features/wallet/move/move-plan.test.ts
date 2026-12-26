/**
 * Tests for the Move route planner and saved run record (issue #1044).
 *
 * The route table is written as literal expected cells (the issue's table is
 * the test's expected answer, not something to derive from the code), the six
 * not-possible cases assert their exact small/strong pair in the issue's
 * order, and the run record is walked step by step. Persistence runs against
 * a real key/value store, not a spy.
 *
 * Run: cd apps/hybrid-expo && pnpm exec tsx --test features/wallet/move/move-plan.test.ts
 *
 * AsyncStorage is a native module and cannot load under `tsx`, so it is replaced
 * in `require.cache` before move-runs is imported (same pattern as
 * activation.test.ts); the backing map models the disk that survives a call.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { MoveAppPlace, MoveDestination, MovePlanInput, MovePlanOk, MoveReason, MovePlace, MoveRun, MoveStep } from './move-plan';
import type { SwapToken } from '@/features/swap/swap.types';
import type { WalletSummary } from '@myboon/shared/wallet-summary';

/** The disk, outside the module cache. */
const disk = new Map<string, string>();
const RUNS_STORE = 'wallet.move.runs.v1';

const asyncStorageId = require.resolve('@react-native-async-storage/async-storage');
require.cache[asyncStorageId] = {
  id: asyncStorageId,
  filename: asyncStorageId,
  loaded: true,
  exports: {
    __esModule: true,
    default: {
      getItem: async (key: string) => disk.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        disk.set(key, value);
      },
      removeItem: async (key: string) => {
        disk.delete(key);
      },
    },
  },
} as never;

const {
  moveSourcesFrom,
  moveDestinations,
  planMove,
  startMoveRun,
  beginStep,
  completeStep,
  failStep,
  markUnknown,
  cancelStep,
  retryRun,
  moneyLocation,
} = require('./move-plan') as typeof import('./move-plan');
const { saveMoveRun, loadMoveRuns, removeMoveRun } = require('./move-runs') as typeof import('./move-runs');

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';

function heldToken(address: string, symbol: string, usdValue: number | null, decimals = 6): SwapToken {
  return { address, symbol, name: symbol, decimals, balanceAtomic: '0', usdValue };
}

const USDC_TOKEN = heldToken(USDC_MINT, 'USDC', 5);
const SOL_TOKEN = heldToken(SOL_MINT, 'SOL', 12, 9);
const JUP_TOKEN = heldToken(JUP_MINT, 'JUP', 3);

const polymarket: MoveAppPlace = { kind: 'app', app: 'polymarket' };
const phoenix: MoveAppPlace = { kind: 'app', app: 'phoenix' };
const pacifica: MoveAppPlace = { kind: 'app', app: 'pacifica' };
const usdc = { kind: 'token', token: USDC_TOKEN } as const;
const sol = { kind: 'token', token: SOL_TOKEN } as const;
const jup = { kind: 'token', token: JUP_TOKEN } as const;

/** The six places of the route table, in its row/column order. */
const PLACES: readonly MovePlace[] = [polymarket, phoenix, pacifica, usdc, sol, jup];
const PLACE_NAMES = ['Polymarket', 'Phoenix', 'Pacifica', 'USDC', 'SOL', 'JUP'];

const SAME_PLACE: MoveReason = { line: 'Not possible · Pick two different places', strong: 'Choose another To' };
/** Too little SOL for a Solana fee: the tile shows the wallet address + copy in place of the small line. */
const NEEDS_SOL: MoveReason = { line: 'No SOL for network fees', strong: 'Keep 0.005 SOL in your wallet', needsSol: true };

/** The issue's route table, as literal cells; null marks "not possible (same place)". */
const ROUTE_TABLE: (readonly string[] | null)[][] = [
  [null, ['withdraw polymarket', 'deposit phoenix'], ['withdraw polymarket', 'deposit pacifica'], ['withdraw polymarket'], ['withdraw polymarket', 'swap USDC→SOL'], ['withdraw polymarket', 'swap USDC→JUP']],
  [['withdraw phoenix', 'deposit polymarket'], null, ['withdraw phoenix', 'deposit pacifica'], ['withdraw phoenix'], ['withdraw phoenix', 'swap USDC→SOL'], ['withdraw phoenix', 'swap USDC→JUP']],
  [['withdraw pacifica', 'deposit polymarket'], ['withdraw pacifica', 'deposit phoenix'], null, ['withdraw pacifica'], ['withdraw pacifica', 'swap USDC→SOL'], ['withdraw pacifica', 'swap USDC→JUP']],
  [['deposit polymarket'], ['deposit phoenix'], ['deposit pacifica'], null, ['swap USDC→SOL'], ['swap USDC→JUP']],
  [['swap SOL→USDC', 'deposit polymarket'], ['swap SOL→USDC', 'deposit phoenix'], ['swap SOL→USDC', 'deposit pacifica'], ['swap SOL→USDC'], null, ['swap SOL→JUP']],
  [['swap JUP→USDC', 'deposit polymarket'], ['swap JUP→USDC', 'deposit phoenix'], ['swap JUP→USDC', 'deposit pacifica'], ['swap JUP→USDC'], ['swap JUP→SOL'], null],
];

function describeStep(step: MoveStep): string {
  return step.kind === 'swap' ? `swap ${step.fromSymbol}→${step.toSymbol}` : `${step.kind} ${step.app}`;
}

/** A plan request with generous balances; the extras override exactly one knob. */
function planRequest(from: MovePlace, to: MoveDestination, extra: Partial<MovePlanInput> = {}): MovePlanInput {
  return { from, to, amountUi: 10, amountUsd: 10, fromBalanceUi: 1000, solBalanceUi: 100, ...extra };
}

function expectOk(request: MovePlanInput): MoveStep[] {
  const answer = planMove(request);
  if (!answer.ok) {
    assert.fail(`expected a plan, got "${answer.reason.line}"`);
  }
  return answer.steps;
}

function expectReject(request: MovePlanInput, reason?: MoveReason): void {
  const answer = planMove(request);
  if (answer.ok) {
    assert.fail(`expected a rejection (${answer.steps.map(describeStep).join(', ')}), got a plan`);
  }
  if (reason !== undefined) {
    assert.deepStrictEqual(answer.reason, reason);
  }
}

interface RunRequest extends MovePlanInput {
  to: MovePlace;
}

function runRequest(from: MovePlace, to: MovePlace, amountUi = 10, solBalanceUi = amountUi + 100): RunRequest {
  return { from, to, amountUi, amountUsd: amountUi, fromBalanceUi: amountUi * 50, solBalanceUi };
}

function startRun(request: RunRequest): MoveRun {
  const answer = planMove(request);
  if (!answer.ok) {
    assert.fail(`expected a plan, got "${answer.reason.line}"`);
  }
  return startMoveRun(answer as MovePlanOk, request.from, request.to, request.amountUi as number);
}

describe('Move planner routes', () => {
  describe('moveSourcesFrom', () => {
    it('uses cross withdrawals only and rejects an unknown limit even on a prefilled route', () => {
      const summary = summaryFixture(1, 2.5, 3);
      const slot = summary.apps.phoenix;
      Object.assign(slot.summary!, { collateralUsd: 11, availableMarginUsd: 6, equityUsd: 12 });
      const source = () => moveSourcesFrom(summary, [])[1];
      assert.equal(source().balanceUsd, 2.5);
      const request = (amountUi: number) => planRequest(phoenix, usdc, { fromBalanceUi: source().balanceUsd, amountUi });
      expectOk(request(2.5));
      expectReject(request(2.500001));
      delete slot.summary!.withdrawableUsdc;
      assert.equal(source().disabled, true);
      assert.equal(source().balanceUsd, null);
      expectReject(request(1));
      slot.summary!.withdrawableUsdc = 2.5;
      slot.status = 'unavailable';
      expectReject(request(1));
      expectOk(planRequest(usdc, phoenix));
    });

    it('lists apps with their cash, then held tokens by USD value', () => {
      const options = moveSourcesFrom(summaryFixture(120, 0, 50), [JUP_TOKEN, SOL_TOKEN, USDC_TOKEN]);
      assert.deepStrictEqual(options, [
        { id: 'polymarket', name: 'Polymarket', place: polymarket, balanceUsd: 120, disabled: false },
        { id: 'phoenix', name: 'Phoenix', place: phoenix, balanceUsd: 0, disabled: true },
        { id: 'pacifica', name: 'Pacifica', place: pacifica, balanceUsd: 50, disabled: false },
        { id: SOL_MINT, name: 'SOL', place: sol, balanceUsd: 12, disabled: false },
        { id: USDC_MINT, name: 'USDC', place: usdc, balanceUsd: 5, disabled: false },
        { id: JUP_MINT, name: 'JUP', place: jup, balanceUsd: 3, disabled: false },
      ]);
    });

    it('keeps unknown Phoenix cash null and disabled, independent of other venues', () => {
      const unknownCash = summaryFixture(null, null, null);
      const unavailable = summaryFixture(120, 0, 50);
      unavailable.apps.pacifica = { status: 'unavailable', valueUsd: 200, summary: null, error: 'upstream failed' };
      for (const summary of [null, unknownCash]) {
        const phoenixOption = moveSourcesFrom(summary, []).find((opt) => opt.id === 'phoenix');
        assert.deepStrictEqual(phoenixOption, { id: 'phoenix', name: 'Phoenix', place: phoenix, balanceUsd: null, disabled: true });
      }
      const pacificaOption = moveSourcesFrom(unavailable, []).find((opt) => opt.id === 'pacifica');
      assert.ok(pacificaOption);
      assert.equal(pacificaOption.disabled, true);
      assert.equal(pacificaOption.balanceUsd, 0);
    });

    it('sorts unknown token values last, by the rule heldTokensFromBalances uses', () => {
      const unknown = heldToken('MintZZZZ', 'ZZZ', null);
      const options = moveSourcesFrom(summaryFixture(1, 1, 1), [unknown, SOL_TOKEN, USDC_TOKEN]);
      assert.deepStrictEqual(
        options.slice(3).map((opt) => opt.name),
        ['SOL', 'USDC', 'ZZZ'],
      );
    });
  });

  describe('moveDestinations', () => {
    it('offers enabled apps, SOL and USDC — no Other token… row', () => {
      const destinations = moveDestinations([SOL_TOKEN, USDC_TOKEN]);
      assert.deepStrictEqual(
        destinations.map((opt) => opt.id),
        ['polymarket', 'phoenix', SOL_MINT, USDC_MINT],
      );
      assert.ok(destinations.every((opt) => opt.place.kind === 'app' || opt.place.kind === 'token'));
      assert.ok(!destinations.some((opt) => opt.name === 'Other token…'));
    });

    it('does not offer any other held token as a destination, though it can still be a source', () => {
      const held = [JUP_TOKEN, SOL_TOKEN, USDC_TOKEN];
      assert.deepStrictEqual(
        moveDestinations(held).map((opt) => opt.id),
        ['polymarket', 'phoenix', SOL_MINT, USDC_MINT],
      );
      assert.ok(moveSourcesFrom(summaryFixture(1, 1, 1), held).some((opt) => opt.id === JUP_MINT));
    });
  });

  describe('planMove route table', () => {
    for (let fromIndex = 0; fromIndex < 6; fromIndex++) {
      for (let toIndex = 0; toIndex < 6; toIndex++) {
        const expected = ROUTE_TABLE[fromIndex][toIndex];
        const from = PLACES[fromIndex];
        const to = PLACES[toIndex];
        it(`${PLACE_NAMES[fromIndex]} → ${PLACE_NAMES[toIndex]}`, () => {
          if (to === pacifica && from !== pacifica) {
            expectReject(planRequest(from, to), { line: 'Pacifica is exit only', strong: 'Choose another To' });
            return;
          }
          if (expected === null) {
            expectReject(planRequest(from, to), SAME_PLACE);
            return;
          }
          assert.deepStrictEqual(expectOk(planRequest(from, to)).map(describeStep), expected);
        });
      }
    }

    it('carries the exact step copy', () => {
      assert.deepStrictEqual(expectOk(planRequest(polymarket, phoenix)), [
        { kind: 'withdraw', app: 'polymarket', name: 'Withdrawing from Polymarket' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]);
      assert.deepStrictEqual(expectOk(planRequest(sol, phoenix)), [
        { kind: 'swap', fromSymbol: 'SOL', toSymbol: 'USDC', name: 'Swapping SOL → USDC' },
        { kind: 'deposit', app: 'phoenix', name: 'Depositing to Phoenix' },
      ]);
      assert.deepStrictEqual(expectOk(planRequest(usdc, jup)), [
        { kind: 'swap', fromSymbol: 'USDC', toSymbol: 'JUP', name: 'Swapping USDC → JUP' },
      ]);
    });
  });

  describe("planMove not possible, in the issue's order", () => {
    it('amount 0 or empty enters first', () => {
      for (const amount of ['', '  ', 0, -3, 'abc']) {
        expectReject(planRequest(polymarket, phoenix, { amountUi: amount }), { line: 'Enter an amount', strong: '' });
      }
    });

    it('same place, including one shared mint', () => {
      expectReject(planRequest(polymarket, polymarket), SAME_PLACE);
      expectReject(planRequest(usdc, usdc), SAME_PLACE);
      // Two tokens sharing a symbol but not a mint are the same money either way.
      expectReject(planRequest(usdc, { kind: 'token', token: heldToken('OtherUsdcMint', 'USDC', 1) }), SAME_PLACE);
    });

    it('amount above the balance names the source', () => {
      expectReject(planRequest(polymarket, phoenix, { amountUi: 200, amountUsd: 200, fromBalanceUi: 120 }), {
        line: 'Not possible · Not enough USDC in Polymarket',
        strong: 'Lower the amount',
      });
      expectReject(planRequest(sol, phoenix, { amountUi: 50, amountUsd: 50, fromBalanceUi: 20 }), {
        line: 'Not possible · Not enough SOL',
        strong: 'Lower the amount',
      });
    });

    it('Pacifica source at or below $1 charges $1 to withdraw', () => {
      for (const usd of [1, 0.5]) {
        expectReject(planRequest(pacifica, polymarket, { amountUsd: usd }), {
          line: 'Not possible · Pacifica charges $1 to withdraw',
          strong: 'Enter more than $1',
        });
      }
      assert.ok(expectOk(planRequest(pacifica, polymarket, { amountUsd: 1.01 })).length >= 1);
    });

    it('SOL below 0.005 left over rejects the Solana legs', () => {
      // `needsSol` tells the tile to show the wallet address and a copy button
      // in place of the small line.
      expectReject(planRequest(usdc, sol, { solBalanceUi: 0.0049 }), NEEDS_SOL);
      // A SOL source pays the fees out of what it is moving.
      expectReject(planRequest(sol, phoenix, { amountUi: 0.4, amountUsd: 0.4, solBalanceUi: 0.404 }), NEEDS_SOL);
      assert.ok(expectOk(planRequest(usdc, sol, { solBalanceUi: 0.005 })).length >= 1);
      assert.ok(expectOk(planRequest(sol, phoenix, { amountUi: 0.4, amountUsd: 0.4, solBalanceUi: 0.41 })).length >= 1);
    });

    it('Max on SOL plans: the rule counts whole lamports, not floating point (#1062)', () => {
      // Holding 0.092155777 SOL and tapping Max (From = SOL): the user keeps
      // exactly 5_000_000 lamports, so the move plans — even though
      // 0.092155777 − 0.087155777 is 0.004999999999… in floating point.
      expectOk(planRequest(sol, phoenix, { amountUi: 0.087155777, fromBalanceUi: 0.092155777, solBalanceUi: 0.092155777 }));
      // One more lamport typed: 92_155_777 − 8_720_000 leaves 4_955_777 lamports.
      expectReject(planRequest(sol, phoenix, { amountUi: 0.0872, fromBalanceUi: 0.092155777, solBalanceUi: 0.092155777 }), NEEDS_SOL);
    });

    it('a plan of only a Polymarket withdraw needs no SOL at all', () => {
      assert.deepStrictEqual(expectOk(planRequest(polymarket, usdc, { solBalanceUi: 0.0001 })).map(describeStep), ['withdraw polymarket']);
    });

    it('checks run in the issue order, not in parallel', () => {
      expectReject(planRequest(polymarket, polymarket, { amountUi: 0 }), { line: 'Enter an amount', strong: '' });
      expectReject(planRequest(sol, phoenix, { amountUi: 50, amountUsd: 50, fromBalanceUi: 20, solBalanceUi: 0 }), {
        line: 'Not possible · Not enough SOL',
        strong: 'Lower the amount',
      });
    });

  });
});

describe('Move run record', () => {
  it('starts at the source and walks withdraw → deposit', () => {
    const run = startRun(runRequest(polymarket, phoenix, 100));
    assert.ok(run.id.length >= 10);
    assert.equal(typeof run.createdAt, 'number');
    assert.notEqual(run.id, startRun(runRequest(polymarket, phoenix, 100)).id);
    assert.deepStrictEqual(moneyLocation(run), { where: 'Polymarket', amountUi: 100, symbol: 'USDC' });
    assert.deepStrictEqual(run.stepResults, ['', '']);

    assert.equal(beginStep(run), 0);
    assert.equal(run.runningStep, 0);
    completeStep(run, 'withdraw done', { amountUi: 100, symbol: 'USDC' });
    assert.equal(run.completed, 1);
    assert.equal(run.runningStep, null);
    assert.equal(run.stepResults[0], 'withdraw done');
    assert.deepStrictEqual(moneyLocation(run), { where: 'your Solana wallet', amountUi: 100, symbol: 'USDC' });

    assert.equal(beginStep(run), 1);
    completeStep(run, 'deposit done');
    assert.equal(run.completed, 2);
    assert.deepStrictEqual(moneyLocation(run), { where: 'Phoenix', amountUi: 100, symbol: 'USDC' });

    // A spent record: nothing begins or completes again.
    assert.equal(beginStep(run), null);
    completeStep(run, 'stray');
    assert.equal(run.completed, 2);
    assert.equal(run.stepResults.length, 2);
  });

  it('a token source starts in your Solana wallet with its own symbol', () => {
    const run = startRun(runRequest(sol, phoenix, 200));
    assert.deepStrictEqual(moneyLocation(run), { where: 'your Solana wallet', amountUi: 200, symbol: 'SOL' });
    assert.equal(run.heldSymbol, 'SOL');
  });

  it('keeps what completeStep recorded after a swap, and retry does not repeat step 1', () => {
    const run = startRun(runRequest(sol, phoenix, 200));
    assert.equal(beginStep(run), 0);
    completeStep(run, 'swap done', { amountUi: 156, symbol: 'USDC' });
    assert.equal(run.completed, 1);
    assert.deepStrictEqual(moneyLocation(run), { where: 'your Solana wallet', amountUi: 156, symbol: 'USDC' });

    assert.equal(beginStep(run), 1);
    failStep(run);
    assert.equal(run.failedAt, 1);
    assert.deepStrictEqual(moneyLocation(run), { where: 'your Solana wallet', amountUi: 156, symbol: 'USDC' });

    retryRun(run);
    assert.equal(run.failedAt, null);
    assert.equal(run.cancelledAt, null);
    assert.equal(run.completed, 1);
    assert.equal(beginStep(run), 1);
  });

  it('a failed withdraw leaves the money in Polymarket and retry re-runs it', () => {
    const run = startRun(runRequest(polymarket, phoenix, 100));
    assert.equal(beginStep(run), 0);
    failStep(run);
    assert.equal(run.failedAt, 0);
    assert.equal(moneyLocation(run).where, 'Polymarket');
    retryRun(run);
    assert.equal(beginStep(run), 0);
  });

  it('an unknown step is never re-run, not even after a retry', () => {
    const run = startRun(runRequest(sol, phoenix, 200));
    assert.equal(beginStep(run), 0);
    completeStep(run, 'swap done', { amountUi: 156, symbol: 'USDC' });
    assert.equal(beginStep(run), 1);
    markUnknown(run);
    assert.equal(run.unknownAt, 1);
    retryRun(run);
    assert.equal(run.unknownAt, 1);
    assert.equal(beginStep(run), null);
  });

  it('a cancel mark stops the step, and a retry forgets the cancel only', () => {
    const run = startRun(runRequest(sol, phoenix, 200));
    assert.equal(beginStep(run), 0);
    cancelStep(run);
    assert.equal(run.cancelledAt, 0);
    retryRun(run);
    assert.equal(run.cancelledAt, null);
    assert.equal(beginStep(run), 0);
  });
});

describe('Move run persistence', () => {
  beforeEach(() => {
    disk.clear();
  });

  it('saves under the exact key and reads the record back on a fresh call', async () => {
    const request = runRequest(polymarket, phoenix, 100);
    const run = startRun(request);
    await saveMoveRun(run);
    assert.ok(disk.get(RUNS_STORE));
    assert.equal(JSON.parse(disk.get(RUNS_STORE) as string).length, 1);
    const loaded = await loadMoveRuns();
    assert.equal(loaded.length, 1);
    assert.deepStrictEqual(loaded[0], run);
    const again = await loadMoveRuns();
    assert.deepStrictEqual(again, loaded);
  });

  it('keeps runs newest first and replaces an older copy by id', async () => {
    const first = startRun(runRequest(polymarket, phoenix, 100));
    const second = startRun(runRequest(sol, phoenix, 200));
    await saveMoveRun(first);
    await saveMoveRun(second);
    let loaded = await loadMoveRuns();
    assert.deepStrictEqual(loaded.map((run) => run.id), [second.id, first.id]);
    const updated = { ...second, heldAmountUi: 99 };
    await saveMoveRun(updated);
    loaded = await loadMoveRuns();
    assert.equal(loaded.length, 2);
    assert.equal(loaded[0].id, second.id);
    assert.equal(loaded[0].heldAmountUi, 99);
  });

  it('drops a fully completed run when it is saved', async () => {
    const run = startRun(runRequest(polymarket, phoenix, 100));
    await saveMoveRun(run);
    assert.equal((await loadMoveRuns()).length, 1);
    run.completed = run.steps.length;
    await saveMoveRun(run);
    assert.deepStrictEqual(await loadMoveRuns(), []);
    await removeMoveRun('no such id');
    assert.deepStrictEqual(await loadMoveRuns(), []);
  });

  it('forgets one run by id', async () => {
    const first = startRun(runRequest(polymarket, phoenix, 100));
    await saveMoveRun(first);
    const second = startRun(runRequest(sol, phoenix, 200));
    await saveMoveRun(second);
    await removeMoveRun(first.id);
    const loaded = await loadMoveRuns();
    assert.deepStrictEqual(loaded.map((run) => run.id), [second.id]);
  });

  it('a run saved mid-step with no outcome loads as unknown for that step', async () => {
    const plan = planMove(runRequest(sol, phoenix, 200));
    assert.ok(plan.ok === true);
    const run = { ...startMoveRun({ ok: true, steps: plan.steps }, sol, phoenix, 200), runningStep: 1 };
    await saveMoveRun(run);
    const [loaded] = await loadMoveRuns();
    assert.ok(loaded);
    assert.equal(loaded.runningStep, 1);
    assert.equal(loaded.failedAt, null);
    assert.equal(loaded.unknownAt, 1);
    retryRun(loaded);
    assert.equal(loaded.unknownAt, 1);
    assert.equal(beginStep(loaded), null);
  });

  it('protects unreadable pending receipts from being overwritten by a new move', async () => {
    const run = startRun(runRequest(polymarket, phoenix, 100));
    for (const broken of ['not json', '{"a":1}', '[null]', '[{"steps":[]}]']) {
      disk.set(RUNS_STORE, broken);
      await assert.rejects(loadMoveRuns(), /Cannot read saved moves/);
      await assert.rejects(saveMoveRun(run), /Cannot read saved moves/);
      await assert.rejects(removeMoveRun('anything'), /Cannot read saved moves/);
      assert.equal(disk.get(RUNS_STORE), broken);
    }
  });

  it('treats absent storage as a new wallet', async () => {
    disk.delete(RUNS_STORE);
    assert.deepStrictEqual(await loadMoveRuns(), []);
    await removeMoveRun('anything');
    assert.ok(disk.get(RUNS_STORE) === undefined);
  });
});

function summaryFixture(polymarketCash: number | null, phoenixCash: number | null, pacificaCash: number | null): WalletSummary {
  return {
    solana: null,
    evm: null,
    fetchedAt: '2026-12-04T00:00:00.000Z',
    apps: {
      polymarket: {
        status: 'ok',
        valueUsd: polymarketCash,
        summary: { cashUsd: polymarketCash, openPositionsValueUsd: null, readyToCollectUsd: null, totalPnlUsd: null, openPositionCount: 0 },
      },
      phoenix: {
        status: 'ok',
        valueUsd: phoenixCash,
        summary: { equityUsd: null, collateralUsd: null, withdrawableUsdc: phoenixCash, unrealizedPnlUsd: null, positionCount: 0, positions: [] },
      },
      pacifica: {
        status: 'ok',
        valueUsd: pacificaCash,
        summary: { equityUsd: null, availableToSpendUsd: pacificaCash, unrealizedPnlUsd: null, positionCount: 0, positions: [] },
      },
      meteora: { status: 'not_connected', valueUsd: null, summary: null },
      spot: { status: 'not_connected', valueUsd: null, summary: null },
    },
  } as WalletSummary;
}
