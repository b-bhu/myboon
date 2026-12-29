import { AssetType, PositionFilterType, PositionStatus, type Position, type SecureClient } from '@polymarket/client';
import { fetchBalanceAllowance } from '@polymarket/client/actions';
import { readDraft } from '../accessReads';
import { sameTarget } from '../accessReturn';
import { sharesAvailable } from '../accountOverview';
import { fetchOrderbook } from '../catalog/reads';
import { operationKey, type DispatchContext, type OperationOwner } from '../operationGuard';
import { matchesOwner } from '../operationRecovery';
import { units } from '../orderUnits';
import { fetchOpenOrders, postReviewedOrder } from '../polymarket.api';
import type { PolymarketInspectionTarget } from '../polymarket.navigation';
import { missingSalePermissions } from '../tradePermissions';
import { owns, positionStatus } from './exposure';
import { verifyMarket } from './readExposure';
import { reviewSale, type SaleInput, type SaleReview, type SaleSnapshot } from './sellReview';

function unavailable(): never {
  throw new Error('Could not verify this position.');
}

/** Never use a wallet summary or a single, possibly incomplete page to authorize a sale. */
export async function heldForEvent(client: SecureClient, owner: OperationOwner, eventId: string, signal: AbortSignal) {
  const rows: Position[] = [];
  let complete = false;
  if (!matchesOwner(client, owner) || signal.aborted) unavailable();
  for await (const page of client.listPositions({
    eventId: [eventId], status: PositionStatus.Open, filterType: PositionFilterType.Tokens,
    filterAmount: 0, includeArchived: true, pageSize: 100,
  }, { signal })) {
    if (page.limitReached || signal.aborted || !matchesOwner(client, owner) ||
        page.items.some(row => row.wallet.toLowerCase() !== owner.wallet.toLowerCase())) unavailable();
    rows.push(...page.items);
    complete = !page.hasMore;
  }
  return complete ? rows : unavailable();
}

export async function readSale(client: SecureClient, owner: OperationOwner,
  target: PolymarketInspectionTarget, signal: AbortSignal): Promise<SaleSnapshot | null> {
  const checked = Date.now();
  const current = () => !signal.aborted && matchesOwner(client, owner);
  if (!current()) unavailable();
  const { assetId, conditionId } = target;
  // Establish the reservation watermark first. Never combine earlier position
  // reads with a subsequent release of a sell lock.
  const orders = await fetchOpenOrders(client).catch(() => null);
  const verified = () => current() && orders?.current?.() !== false;
  if (!verified()) unavailable();
  const [selected, draft, held, closeOnly, balance, book] = await Promise.all([
    verifyMarket({ heldAsset: assetId, conditionId }, signal),
    // Reuse the same public rules, geographic eligibility and CLOB metadata as
    // Buy. A sale requires no cash and may be permitted on a close-only account.
    readDraft(target, null, null),
    heldForEvent(client, owner, target.eventId, signal),
    client.fetchClosedOnlyMode(),
    fetchBalanceAllowance(client, {
      assetId, assetType: target.version === 'v2' ? AssetType.CONDITIONAL_V2 : AssetType.CONDITIONAL,
    }, { signal }),
    fetchOrderbook(assetId).catch(() => null),
  ]);
  if (!verified() || !selected || !sameTarget(selected.link, target) ||
      typeof balance.balance !== 'string' || !/^\d+$/.test(balance.balance)) unavailable();
  const matches = held.filter(row => row.assetId === assetId);
  // A stale indexer must not permit a repeat sale, or imply a final exit.
  if (!matches.length && BigInt(balance.balance) === 0n) return null;
  const row = matches[0];
  if (matches.length !== 1 || !owns(row, owner.wallet, selected) ||
      !units(Number(row.currentSize)) || units(Number(row.currentSize)) !== BigInt(balance.balance) ||
      !draft?.access.fresh || !sameTarget(draft.target, target) ||
      positionStatus(selected, row, Date.now()) !== 'Open' ||
      positionStatus({ ...selected, line: selected.direct }, row, Date.now()) !== 'Open') unavailable();
  const venue = draft.access.venue !== 'open' ? draft.access.venue :
    closeOnly === false ? 'open' : closeOnly === true ? 'close-only' : 'unknown';
  const scope = draft.permissionScope;
  const approved = (venue === 'open' || venue === 'close-only') && !(await missingSalePermissions(owner.wallet, scope)).length;
  if (!verified()) unavailable();
  const ends = [draft.cutoff, selected.cutoff].filter((ts): ts is number => ts != null);
  return {
    account: operationKey(owner), checked, target, label: selected.label, question: draft.rules.question,
    terms: JSON.stringify([draft.rules.key, draft.rules.terms, draft.rules.source, draft.rules.start]),
    cutoff: ends.length ? Math.min(...ends) : null, reference: draft.rules.target,
    inventory: sharesAvailable(assetId, row.currentSize, orders), ordersCurrent: orders?.current,
    fees: draft.fees, scope, venue, approved, book,
  };
}

export function submitSale(client: SecureClient, owner: OperationOwner, review: SaleReview,
  input: SaleInput, attempt: DispatchContext) {
  return postReviewedOrder(client, owner, review.order, review, attempt, async () => {
    const fresh = await readSale(client, owner, review.target, new AbortController().signal);
    if (!fresh || !attempt.current() || !matchesOwner(client, owner)) return false;
    const checked = reviewSale(fresh, input, Date.now());
    return checked.ok && checked.review.signature === review.signature;
  });
}
