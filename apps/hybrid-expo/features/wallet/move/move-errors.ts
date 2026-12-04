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
