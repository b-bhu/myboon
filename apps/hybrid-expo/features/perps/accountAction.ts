import { resumePreview } from './registrationPreview';
import type { Account } from './profile/contract';

export function accountAction(data: Account) {
  if (data.status === 'restricted') return 'Trading restricted';
  if (data.status === 'unregistered' || data.status === 'activation_required') {
    if (data.pending && !resumePreview(data)) return 'Check registration status';
    return data.status === 'unregistered' ? 'Open Phoenix account' : 'Activate Phoenix account';
  }
  // Fully allocated collateral is different from an empty account.
  if (
    data.status === 'ready' &&
    data.pending === null &&
    data.equityUsd === 0 &&
    data.accounts?.length &&
    data.accounts.every(
      (a) =>
        a.depositedUsdc === 0 &&
        a.positions.length === 0 &&
        a.orders.every((o) => o.orders?.length === 0) &&
        !a.triggers?.length,
    )
  )
    return 'Deposit to trade';
  return 'Trade';
}
