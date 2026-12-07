/**
 * Move step errors (issue #1044): the three outcomes every Move leg
 * (#1045 Phoenix/Pacifica withdraw, #1046 swap, #1047 deposit) reports to the
 * run record. `MoveStepCancelled` — the user backed out in time; nothing
 * changed. `MoveStepFailed` — the leg ran and failed; `step` names the step
 * that was running. `MoveStepUnknown` — the leg was sent on chain but its
 * outcome never settled; `signature` is the transaction sent.
 */

export class MoveStepCancelled extends Error {
  constructor(message = 'Move step cancelled.') {
    super(message);
    this.name = 'MoveStepCancelled';
  }
}

export class MoveStepFailed extends Error {
  readonly step: string;
  constructor(step: string, message = `Move step failed: ${step}.`) {
    super(message);
    this.name = 'MoveStepFailed';
    this.step = step;
  }
}

export class MoveStepUnknown extends Error {
  readonly signature: string;
  constructor(signature: string, message = `Move step sent but outcome unknown: ${signature}.`) {
    super(message);
    this.name = 'MoveStepUnknown';
    this.signature = signature;
  }
}

/**
 * The "Not possible" small line above the off slider for a quote that failed.
 * The line is one short row, so the long swap-impact sentence (which stays
 * whole in the Withdraw modal) shrinks to "Cost 0.150% too high" here; every
 * other message passes through as it was.
 */
export function moveNotPossibleLine(error: string | null | undefined): string {
  const text = error ?? '';
  const impact = /^Bridge swap impact is ([\d.]+)%/u.exec(text);
  return impact ? `Not possible · Cost ${impact[1]}% too high` : `Not possible · ${text}`;
}

/**
 * The failed balance-read copy (issue #1059): a read that broke before
 * anything was signed fails the step with it (the run store's step-open
 * read, the Pacifica leg's baseline read). Defined here so both the store
 * and the legs share the one string; move-run-store.ts re-exports it.
 */
export const BALANCE_READ_FAILED = "Couldn't read your balances. Nothing was sent.";

/**
 * The nothing-to-check copy (issue #1060): a checking step with no key the
 * check could use says this above the slider once its check tap ran — there
 * is nothing left to resolve, only a Dismiss. Defined here so the store and
 * the MovePanel share the one string; move-run-store.ts re-exports it.
 */
export const NOTHING_TO_CHECK = "We can't tell if this step went through. Check your balances before moving again.";
