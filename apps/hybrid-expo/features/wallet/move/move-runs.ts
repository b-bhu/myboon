/**
 * Move run persistence (issue #1044): the saved run record lives in
 * AsyncStorage under key `wallet.move.runs.v1`, newest first. Persistence
 * only — the run state machine is move-plan.ts; a fully completed run is
 * never kept (saveMoveRun removes it), and a run loaded mid-step with no
 * recorded outcome is treated as unknown for that step (never re-run).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MoveRun } from './move-plan';
import { saveTransferEvidence } from '@/features/polymarket/moveTransfer';

const RUNS_STORE = 'wallet.move.runs.v1';

/**
 * Save a run (or forget it: a run with all steps completed is removed).
 * The record is stored newest first and replaces any older copy of itself.
 */
export async function saveMoveRun(run: MoveRun): Promise<void> {
  if (run.polymarket) await saveTransferEvidence(AsyncStorage, run);
  if (run.completed >= run.steps.length) {
    await removeMoveRun(run.id);
    return;
  }
  const runs = await readAll();
  await writeAll([run, ...runs.filter((saved) => saved.id !== run.id)]);
}

/** Every saved run, newest first; an unreadable record blocks new sends. */
export async function loadMoveRuns(): Promise<MoveRun[]> {
  const runs = await readAll();
  // A run with `runningStep` set and no outcome was interrupted before it
  // could settle: its fate is unknown, and an unknown step is never re-run.
  return runs.map((run) => {
    if (run.runningStep != null && run.failedAt == null && run.unknownAt == null && run.cancelledAt == null) {
      run.unknownAt = run.runningStep;
    }
    // Older builds persisted Dismiss after one missing RPC response.
    // A saved signature must be checked again before offering that action.
    if (run.unknownAt != null && run.stepResults[run.unknownAt]) run.nothingToCheck = undefined;
    return run;
  });
}

/** Forget one run by id. */
export async function removeMoveRun(id: string): Promise<void> {
  const runs = await readAll();
  if (!runs.some((saved) => saved.id === id)) return;
  await writeAll(runs.filter((saved) => saved.id !== id));
}

async function readAll(): Promise<MoveRun[]> {
  const runs = parseRuns(await AsyncStorage.getItem(RUNS_STORE));
  // A fully completed run has nothing left to do; keep it out of the record.
  return runs.filter((run) => run.completed < run.steps.length);
}

async function writeAll(runs: MoveRun[]): Promise<void> {
  await AsyncStorage.setItem(RUNS_STORE, JSON.stringify(runs));
}

function parseRuns(raw: string | null): MoveRun[] {
  if (raw === null) return [];
  // An unreadable pending receipt must never look like an empty wallet.
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch { throw new Error('Cannot read saved moves'); }
  if (!Array.isArray(parsed) || !parsed.every(item => item && Array.isArray(item.steps)
      && Number.isSafeInteger(item.completed) && Array.isArray(item.stepResults))) {
    throw new Error('Cannot read saved moves');
  }
  return parsed;
}
