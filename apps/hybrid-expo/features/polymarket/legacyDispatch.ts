import { allowsEntry } from '@/lib/app-availability';
import type { SecureClient } from '@polymarket/client';
import { operationKey, readOperationJournal, type OperationAttempt, type OperationOwner } from './operationGuard';

type Action = 'order' | 'setup' | 'deposit' | 'withdraw' | { cancel: string } | { claim: string };
export const recoveryRequired = 'Check the previous Polymarket request in Wallet before trying again.';

// The preview flag selects the screens, never the lifetime of a dispatched
// request. A prepared attempt did not cross the durable send boundary.
export function legacyConflict(rows: OperationAttempt[], action: Action) {
  return rows.some(row => {
    if (typeof action === 'object' && 'cancel' in action) {
      return row.kind === 'cancel' && (row.state === 'pending' || row.state === 'completed') &&
        (row.subject === action.cancel || row.orderId === action.cancel);
    }
    if (typeof action === 'object') {
      return row.kind === 'claim' && ['pending', 'accepted', 'completed'].includes(row.state) &&
        (row.target?.conditionId ?? row.subject).toLowerCase() === action.claim.toLowerCase();
    }
    if (row.state !== 'pending') return false;
    if (action === 'setup') return row.kind === 'setup';
    // Both SDK place*Order paths can recover an allowance by issuing a
    // grant. Do not let them repeat an unverified approval after rollback.
    if (action === 'order' && row.kind === 'setup') return true;
    if (action === 'deposit') return row.kind === 'move';
    // An unacknowledged FOK may already have consumed cash or inventory.
    // Neither an empty open-order page nor an old wallet balance clears it.
    return ['move', 'buy', 'sell', 'cancel'].includes(row.kind);
  });
}

/** Recheck the SDK account after the asynchronous read. Never infer an
 * empty journal from unavailable storage or an invalidated SDK session. */
export async function legacyAllowed(
  client: SecureClient, action: Action, expected?: OperationOwner,
  storage?: Parameters<typeof readOperationJournal>[0],
) {
  try {
    // A reconnect can still restore a readable session without bulk approvals.
    if (action === 'setup' && !allowsEntry('polymarket')) return false;
    const { signer, wallet } = expected ?? client.account;
    const owner = { signer, wallet };
    const key = operationKey(owner);
    // Keep the public SDK catalog usable without native wallet storage.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const disk = storage ?? require('@react-native-async-storage/async-storage').default;
    const rows = await readOperationJournal(disk, owner);
    return operationKey(client.account) === key && !legacyConflict(rows, action);
  } catch {
    return false;
  }
}
