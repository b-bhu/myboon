import type { MoveRun } from '../wallet/move/move-plan';
import { sameWallet } from './moveTransfer';
import type { OperationOwner } from './operationGuard';

type Owner = OperationOwner & { user: string };
type Handoff = { owner: Owner; accepted: boolean; credited: boolean };

// The route carries only an app selector. A fresh, single-use handoff connects
// that opening to a mounted ticket. Nothing here survives sign-out or restart.
let pending: Handoff | undefined;

export function beginFunding(owner: Owner) {
  const entry = { owner, accepted: false, credited: false };
  pending = entry;
  return {
    credited: () => pending === entry && entry.credited,
    cancel: () => { if (pending === entry) pending = undefined; },
  };
}

export function takeFunding(deposit: string) {
  const entry = pending;
  if (!entry || entry.accepted || entry.owner.wallet.toLowerCase() !== deposit.toLowerCase()) return;
  entry.accepted = true;
  return (run: MoveRun) => {
    const transfer = run.polymarket;
    if (pending !== entry || transfer?.direction !== 'deposit' || transfer.phase !== 'credited' ||
        !sameWallet(transfer.owner, entry.owner) || transfer.destination?.toLowerCase() !== deposit.toLowerCase() ||
        !transfer.paid || !Number.isFinite(transfer.paid) || transfer.paid <= 0 ||
        run.completed !== run.steps.length || run.unknownAt != null || run.failedAt != null || run.cancelledAt != null) return;
    entry.credited = true;
  };
}
