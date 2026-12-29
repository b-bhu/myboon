import { CancelledSigningError, TransactionFailedError, type SecureClient } from '@polymarket/client';
import { fetchTransaction } from '@polymarket/client/actions';
import { hasPermission, permission } from './tradePermissions';
import type { DispatchContext, OperationAttempt, OperationOwner, OperationResult } from './operationGuard';
import { orderMatches } from './orderReceipt';

export function matchesOwner(client: SecureClient, owner: OperationOwner) {
  try {
    return client.account.wallet.toLowerCase() === owner.wallet.toLowerCase() &&
      client.account.signer.toLowerCase() === owner.signer.toLowerCase();
  } catch { return false; } // SDK invalidates account getters on disconnect.
}

/** Only authoritative positive evidence can resolve a lost acknowledgement.
 * An empty order page (including the first page) never proves non-execution. */
export async function recoverOrder(
  client: SecureClient, owner: OperationOwner, attempt: OperationAttempt, current: () => boolean,
): Promise<OperationResult> {
  const { target, orderId, kind } = attempt;
  const valid = () => current() && matchesOwner(client, owner);
  if (valid() && (kind === 'buy' || kind === 'sell') && attempt.refusal && !orderId) return 'failed';
  if (!valid() || !target || !orderId || (kind !== 'buy' && kind !== 'sell')) return 'pending';
  const exact = (row: { assetId: string; side: string; makerAddress: string }) => orderMatches(row, owner, attempt);
  const condition = (id: string) => id.toLowerCase() === target.conditionId.toLowerCase();
  try {
    const row = await client.fetchOrder({ orderId: orderId as Parameters<SecureClient['fetchOrder']>[0]['orderId'] });
    if (row) return valid() && row.id === orderId && condition(row.conditionId) && exact(row) ? 'accepted' : 'pending';
  } catch {
    // A settled order can already be absent from this endpoint.
  }
  if (!valid()) return 'pending';
  for await (const page of client.listAccountTrades({ market: target.conditionId })) {
    if (!valid()) return 'pending';
    for (const fill of page.items) {
      if (!condition(fill.conditionId) || !/^(?:TRADE_STATUS_)?CONFIRMED$/.test(fill.status)) continue;
      const ours = fill.traderSide === 'TAKER' ? fill.takerOrderId === orderId && exact(fill)
        : fill.makerOrders.some(row => row.orderId === orderId && exact(row));
      if (ours) return 'accepted';
    }
  }
  return 'pending';
}

export async function recoverApproval(
  client: SecureClient, owner: OperationOwner, row: OperationAttempt,
): Promise<OperationResult> {
  if (row.kind !== 'setup' || !matchesOwner(client, owner)) return 'pending';
  const approved = await hasPermission(owner.wallet, row.subject);
  if (!matchesOwner(client, owner)) return 'pending';
  if (approved) return 'completed';
  if (row.transactionId) {
    const tx = await fetchTransaction(client, { transactionId: row.transactionId });
    if (matchesOwner(client, owner) && tx.transactionId === row.transactionId &&
        (!row.transactionHash || tx.transactionHash === row.transactionHash) &&
        (tx.state === 'STATE_FAILED' || tx.state === 'STATE_INVALID')) return 'failed';
  }
  return 'pending';
}

// The bulk SDK setup method independently computes a potentially different
// grant list. Bind a single SDK approval to the reviewed token and spender.
export async function approveTrading(
  client: SecureClient, owner: OperationOwner, subject: string, attempt: DispatchContext,
  allowed: () => Promise<boolean>, check = hasPermission,
): Promise<OperationResult> {
  const valid = () => attempt.current() && matchesOwner(client, owner);
  const grant = permission(subject);
  if (!valid() || !(await allowed()) || !valid() || await check(owner.wallet, subject) || !valid()) return 'failed';
  await attempt.beforeDispatch();
  if (!valid()) return 'failed';
  try {
    const handle = grant.standard === 'erc20'
      ? await client.approveErc20({ tokenAddress: grant.token, spenderAddress: grant.spender, amount: 'max' })
      : await client.approveErc1155ForAll({ tokenAddress: grant.token, operatorAddress: grant.spender, approved: true });
    await attempt.recordIds({ transactionId: handle.transactionId ?? undefined,
      transactionHash: handle.transactionHash ?? undefined });
    if (!valid()) return 'pending';
    const outcome = await handle.wait();
    await attempt.recordIds({ transactionId: outcome.transactionId ?? undefined, transactionHash: outcome.transactionHash });
  } catch (error) {
    if (CancelledSigningError.isError(error) || TransactionFailedError.isError(error)) return 'failed';
    throw error;
  }
  return valid() && await check(owner.wallet, subject) && valid() ? 'completed' : 'pending';
}
