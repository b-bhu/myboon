import type { Activity, Position } from '@polymarket/client';
import type { TransferEvidence } from './moveTransfer';
import type { ClaimRecord, OperationAttempt, OperationOwner } from './operationGuard';
import { claimStatus } from './redeemErrors';
import { disposition, type OrderSnapshot } from './orderLifecycle';
import { orderReceipt } from './orderReceipt';
import { UNIT } from './orderUnits';
import type { HistoryTrade, OpenOrder } from './polymarket.api';
import type { PolymarketInspectionTarget } from './polymarket.navigation';

const identity = (...parts: unknown[]) => JSON.stringify(parts);
const lower = (value: string) => value.toLowerCase();
const same = (a: string, b: string) => lower(a) === lower(b);
const timestamp = (value?: number) => value && Number.isSafeInteger(value) && value > 0 ? value : undefined;
const transaction = (value?: string | null) => value && /^0x[\da-f]{64}$/i.test(value) ? lower(value) : undefined;

/** Compare SDK decimals without converting them to floating point or
 * overwriting the spelling on the original receipt. */
export function evidenceDecimal(value: string) {
  if (!/^\d+(?:\.\d+)?$/.test(value)) return value;
  const [whole, fraction = ''] = value.split('.');
  const integer = whole.replace(/^0+(?=\d)/, '');
  const tail = fraction.replace(/0+$/, '');
  return tail ? integer + '.' + tail : integer;
}

function millionths(raw: string) {
  const value = evidenceDecimal(raw);
  if (!/^\d+(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}

function confirmedShares(fills: HistoryLeg[]) {
  let total = 0n;
  for (const fill of fills) {
    if (fill.state !== 'CONFIRMED') continue;
    const quantity = millionths(fill.shares);
    if (quantity == null) return null;
    total += quantity;
  }
  return total;
}

/** Keep the original decimal and millisecond timestamp for settlement checks.
 * A missing outcome index is not proof of either side. */
export function redeemEvidence(row: Activity, wallet: string) {
  if (row.type !== 'REDEEM' || row.isCombo || !same(row.wallet, wallet) || !transaction(row.transactionHash) ||
      !/^0x[\da-f]{64}$/i.test(row.conditionId) || !timestamp(row.timestamp) ||
      !/^\d+(?:\.\d+)?$/.test(row.amount)) return null;
  return { wallet: row.wallet, conditionId: row.conditionId, transactionHash: row.transactionHash,
    timestamp: row.timestamp, amount: row.amount,
    ...(row.outcomeIndex != null && { outcomeIndex: row.outcomeIndex }) };
}
export type RedeemEvidence = NonNullable<ReturnType<typeof redeemEvidence>>;

/** A condition receipt and the individual outcome rows must agree. Any
 * zero-award leg can be absent. An absent index cannot identify a side. */
export function exactRedemption(rows: RedeemEvidence[], owner: OperationOwner, hash: string, condition: string, award: ClaimRecord) {
  const positive = award.legs.filter(l => l.gross !== '0');
  if (!positive.length || rows.length < positive.length || rows.length > award.legs.length) return false;
  const indices = new Set<number>();
  for (const row of rows) {
    const index = row.outcomeIndex;
    const leg = award.legs.find(l => l.index === index);
    if (!leg || index == null || indices.has(index) || !same(row.wallet, owner.wallet) ||
        !same(hash, row.transactionHash) || !same(condition, row.conditionId) ||
        evidenceDecimal(row.amount) !== evidenceDecimal(leg.gross)) return false;
    indices.add(index);
  }
  return positive.every(leg => indices.has(leg.index));
}

export type HistoryLeg = {
  tradeId?: string; orderId?: string; transactionHash?: string; at?: number;
  shares: string; price: string; amount?: string; state: string;
};
export type HistoryRow = {
  id: string; at?: number; title: string; status: string; question?: string; outcome?: string;
  conditionId?: string; assetId?: string; target?: PolymarketInspectionTarget;
  orderId?: string; order?: OpenOrder; attempt?: OperationAttempt; related?: string[];
  fills: HistoryLeg[]; transactionHash?: string; amount?: string; transfer?: TransferEvidence;
  redemption?: RedeemEvidence; incomplete?: boolean; gross?: string; missingFills?: boolean;
};
export type HistorySources = {
  activity: Activity[]; trades: HistoryTrade[]; closed: Position[];
  orders?: OrderSnapshot; moves: TransferEvidence[]; attempts: OperationAttempt[];
};

// Activity has no event ID below a transaction. Preserve distinct trade legs
// within a batch. The trade service can identify even identical allocations.
export function activityKey(row: Activity) {
  return identity(lower(row.wallet), String(row.type), lower(row.transactionHash),
    'conditionId' in row && lower(row.conditionId), 'assetId' in row && row.assetId,
    'outcomeIndex' in row ? row.outcomeIndex : null, 'side' in row && row.side,
    ...(row.type === 'TRADE' ? [row.shares, row.price, row.amount].map(evidenceDecimal) : []),
    ...(row.type === 'REDEEM' && row.outcomeIndex == null ? [row.outcome, evidenceDecimal(row.amount)] : []));
}
export function closedKey(row: Position) {
  return identity(lower(row.wallet), lower(row.conditionId), row.assetId, row.lastEventAt);
}

export function historyTradeKey(row: HistoryTrade) {
  return identity(row.id, row.traderSide === 'MAKER' ? row.makerOrders.map(m => m.orderId).sort() : row.takerOrderId);
}

function movement(type: string, hash: string, condition = '', asset = '', side = '') {
  return identity(type, lower(hash), lower(condition), asset, side);
}

function tradeTitle(side: string) { return side === 'BUY' ? 'Buy' : 'Sale'; }

function addTrades(rows: Map<string, HistoryRow>, trades: HistoryTrade[], owner: OperationOwner) {
  const byTx = new Map<string, Set<HistoryRow>>();
  const seen = new Map<string, HistoryLeg>();
  for (const trade of trades) {
    const legs = trade.traderSide === 'MAKER' ? trade.makerOrders :
      trade.traderSide === 'TAKER' ? [{ ...trade, orderId: trade.takerOrderId, matchedAmount: trade.size }] : [];
    for (const part of legs) {
      if (!same(part.makerAddress, owner.wallet) || !part.orderId || !trade.id || !['BUY', 'SELL'].includes(part.side)) continue;
      const id = 'order:' + part.orderId;
      const at = timestamp(Date.parse(trade.matchedAt));
      const row: HistoryRow = rows.get(id) ?? { id, orderId: part.orderId,
        conditionId: trade.conditionId, assetId: part.assetId, outcome: part.outcome,
        title: tradeTitle(part.side), status: 'Pending', fills: [] };
      rows.set(id, row);
      if (row.assetId !== part.assetId || !same(row.conditionId!, trade.conditionId) || row.title !== tradeTitle(part.side)) {
        row.incomplete = true;
        continue;
      }
      const tx = transaction(trade.transactionHash);
      const key = identity(part.orderId, trade.id);
      const before = seen.get(key);
      const state = trade.status.replace(/^TRADE_STATUS_/, '');
      if (before) {
        if (evidenceDecimal(before.price) !== evidenceDecimal(part.price) ||
          evidenceDecimal(before.shares) !== evidenceDecimal(part.matchedAmount) ||
          (tx && before.transactionHash && before.transactionHash !== tx) ||
          (before.at && at && at !== before.at) ||
          (state !== before.state && [state, before.state].includes('FAILED'))) row.incomplete = true;
        continue;
      }
      const fill = { orderId: part.orderId, tradeId: trade.id, transactionHash: tx, at,
        shares: part.matchedAmount, price: part.price, state };
      seen.set(key, fill);
      row.fills.push(fill);
      row.at = timestamp(Math.max(row.at ?? 0, at ?? 0));
      if (!tx || state === 'FAILED') continue;
      const slot = movement('TRADE', tx, trade.conditionId, part.assetId, part.side);
      const group = byTx.get(slot) ?? new Set<HistoryRow>();
      group.add(row);
      byTx.set(slot, group);
    }
  }
  return byTx;
}

function addOrders(rows: Map<string, HistoryRow>, orders: OrderSnapshot, stale: boolean) {
  for (const order of [...orders, ...orders.closedOrders ?? []]) {
    const id = 'order:' + order.id;
    const row: HistoryRow = rows.get(id) ?? { id, title: tradeTitle(order.side), orderId: order.id,
      conditionId: order.market, assetId: order.asset_id, outcome: order.outcome, status: 'Submitted', fills: [] };
    rows.set(id, row);
    if (row.assetId !== order.asset_id || !same(row.conditionId!, order.market) || row.title !== tradeTitle(order.side)) {
      row.incomplete = true;
      continue;
    }
    row.order = order;
    row.at = timestamp(Math.max(row.at ?? 0, order.created_at));
    const matched = millionths(order.size_matched);
    const original = millionths(order.original_size);
    const confirmed = confirmedShares(row.fills);
    if (matched == null || original == null || confirmed == null) {
      row.incomplete = true;
      continue;
    }
    if (matched > confirmed) row.missingFills = true;
    if (order.unverified || stale || matched < confirmed ||
        (row.missingFills && row.fills.some(f => f.state === 'FAILED'))) row.incomplete = true;
    if (!row.incomplete) {
      const status = disposition(order);
      row.status = matched > 0n && matched < original ? 'Partial / ' + status : status;
    }
  }
}

function orderAttempt(attempt: OperationAttempt, owner: OperationOwner) {
  const state = orderReceipt(attempt, owner).status;
  if (state === 'not_submitted') return 'Not submitted';
  if (state === 'rejected') return 'Rejected';
  if (state === 'not_filled') return 'Not filled';
  return state === 'submitted' ? 'Submitted' : 'Pending';
}

function addAttempts(rows: Map<string, HistoryRow>, attempts: OperationAttempt[], owner: OperationOwner) {
  for (const a of attempts) {
    if (a.kind === 'setup' || a.kind === 'move') continue;
    const order = a.kind === 'buy' || a.kind === 'sell';
    const id = order && a.orderId ? 'order:' + a.orderId : 'attempt:' + a.id;
    const row: HistoryRow = rows.get(id) ?? {
      id, title: order ? tradeTitle(a.kind.toUpperCase()) : a.kind === 'cancel' ? 'Cancellation' : 'Claim',
      conditionId: a.target?.conditionId, assetId: a.target?.assetId, orderId: a.orderId,
      status: order ? orderAttempt(a, owner) : a.state === 'failed' ? 'Failed' :
        a.state === 'completed' ? 'Completed' : 'Pending', fills: [],
    };
    rows.set(id, row);
    if (order && (!a.target || row.assetId !== a.target.assetId || !same(row.conditionId!, a.target.conditionId) ||
        row.title !== tradeTitle(a.kind.toUpperCase()) || a.subject !== lower(a.target.conditionId) + ':' + a.target.assetId)) {
      row.incomplete = true;
      continue;
    }
    row.attempt = a;
    row.target = a.target;
    if (a.kind === 'claim' && a.claim) {
      row.status = claimStatus(a);
      row.conditionId = a.subject;
      row.assetId ??= a.claim.evidence?.assetId;
      row.at = timestamp(a.claim.settledAt ?? undefined);
      row.outcome = a.claim.legs.map(l => l.label).join(' / ');
      if (a.claim.confirmedAt) row.transactionHash = transaction(a.transactionHash);
    }
    row.at ??= timestamp(a.createdAt);
    if (a.kind === 'cancel') row.orderId = a.orderId ?? a.subject;
  }
  for (const row of rows.values()) {
    if (row.fills.length && !row.incomplete && row.fills.every(f => f.state === 'CONFIRMED')) {
      // Sum only actual, owned allocations. This is fee-exclusive notional,
      // never a balance movement or an estimate of the user's net receipt.
      let gross = 0n;
      for (const fill of row.fills) {
        const shares = millionths(fill.shares);
        const price = millionths(fill.price);
        if (!shares || !price || price >= UNIT) { row.incomplete = true; break; }
        gross += shares * price;
      }
      if (!row.incomplete) {
        const scale = UNIT * UNIT;
        row.gross = evidenceDecimal(String(gross / scale) + '.' + String(gross % scale).padStart(12, '0'));
      }
    }
    if (row.attempt?.tradeIds?.some(id => !row.fills.some(f => f.tradeId === id && f.state === 'CONFIRMED'))) {
      row.missingFills = true;
    }
    if (row.orderId && row.fills.length && !row.order) {
      const confirmed = row.fills.filter(f => f.state === 'CONFIRMED');
      if (confirmed.length === row.fills.length && !row.missingFills) {
        // Confirmed legs alone do not say whether the remainder is still live.
        row.status = 'Fill confirmed';
      } else row.status = row.fills.every(f => f.state === 'FAILED') ? 'Fill failed' : 'Pending';
    }
    if (row.incomplete) row.status = 'Pending verification';
  }
}

function transferRow(move: TransferEvidence, attempt?: OperationAttempt): HistoryRow {
  const status = { credited: 'Credited', failed: 'Failed', preparing: 'Preparing', sending: 'Sending',
    accepted: 'Accepted', bridging: 'Bridging' }[move.phase];
  return { id: 'move:' + move.id, title: move.direction === 'deposit' ? 'Deposit' : 'Withdrawal',
    at: timestamp(move.createdAt), status, attempt, transfer: move, fills: [] };
}

function link(rows: Map<string, HistoryRow>, a: HistoryRow, b?: HistoryRow) {
  if (!b || b === a || !rows.has(b.id)) return;
  (a.related ??= []).push(b.id);
  (b.related ??= []).push(a.id);
}

// A redemption can include both assets of one condition. A target's display
// label is not an outcome index. Only use indices observed for this exact
// account, condition and asset. Conflicting evidence leaves the claim separate.
function joinClaims(rows: Map<string, HistoryRow>, owner: OperationOwner, sources: HistorySources) {
  const claims = new Map<string, HistoryRow[]>();
  const settlements = new Map<string, HistoryRow[]>();
  for (const row of rows.values()) {
    const attempt = row.attempt;
    const claim = attempt?.kind === 'claim' && transaction(attempt.transactionHash);
    const key = attempt && claim ? movement('REDEEM', claim, row.conditionId ?? attempt.subject) :
      row.redemption && movement('REDEEM', row.redemption.transactionHash, row.redemption.conditionId);
    if (!key) continue;
    const group = claim ? claims : settlements;
    group.set(key, [...group.get(key) ?? [], row]);
  }
  if (!claims.size || !settlements.size) return;
  const indices = new Map<string, Set<number>>();
  function record(row: Pick<Position, 'wallet' | 'assetId' | 'conditionId' | 'outcomeIndex'>) {
    if (!same(row.wallet, owner.wallet) || row.outcomeIndex == null) return;
    const key = identity(lower(row.conditionId), row.assetId);
    const seen = indices.get(key) ?? new Set<number>();
    seen.add(row.outcomeIndex);
    indices.set(key, seen);
  }
  for (const row of sources.closed) if (row.status === 'CLOSED') record(row);
  for (const row of sources.activity) if (row.type === 'TRADE' && !row.isCombo) record(row);
  for (const [key, group] of claims) {
    const legs = settlements.get(key);
    if (!legs) continue;
    for (const claim of group) {
      const reviewed = claim.attempt?.claim;
      if (reviewed && claim.attempt?.transactionHash) {
        if (group.length === 1 && exactRedemption(legs.map(l => l.redemption!), owner,
          claim.attempt.transactionHash, claim.attempt.subject, reviewed)) {
          // Keep the original settlement date and show actual legs in the
          // receipt. Never count an SDK redemption as another payout.
          for (const leg of legs) rows.delete(leg.id);
          claim.question = legs[0].question;
          if (legs.length === 1) claim.redemption = legs[0].redemption;
          claim.amount = evidenceDecimal(String(legs.reduce((sum, leg) =>
            sum + millionths(leg.redemption!.amount)!, 0n)).padStart(7, '0').replace(/(\d{6})$/, '.$1'));
        } else {
          for (const leg of legs) link(rows, claim, leg);
        }
        continue;
      }
      const target = claim.target;
      const found = target && indices.get(identity(lower(target.conditionId), target.assetId));
      const eligible = target ? legs.filter(leg => {
        const index = leg.redemption?.outcomeIndex;
        return (index === 0 || index === 1) && found?.size === 1 && found.has(index);
      }) : legs;
      const match = group.length === 1 && eligible.length === 1 ? eligible[0] : undefined;
      if (match) {
        rows.delete(match.id);
        Object.assign(claim, match, { id: claim.id, title: claim.title, assetId: target?.assetId ?? match.assetId });
      }
      for (const leg of legs) if (leg !== match) link(rows, claim, leg);
    }
  }
}

/** Pure, scoped projection. No position balance or price is used to identify a
 * receipt, reconstruct a fee, or decide that an order has filled. */
export function buildTimeline(owner: OperationOwner, sources: HistorySources) {
  const rows = new Map<string, HistoryRow>();
  const txGroups = addTrades(rows, sources.trades, owner);
  const stale = sources.orders?.current?.() === false;
  addOrders(rows, sources.orders ?? [], stale);
  addAttempts(rows, sources.attempts, owner);
  const byAttempt = new Map(sources.attempts.map(a => [a.id, a]));
  const transfers = new Map<string, HistoryRow>();
  for (const move of sources.moves) {
    const attempt = byAttempt.get(move.attemptId);
    if (attempt && (attempt.kind !== 'move' || (attempt.runId && attempt.runId !== move.id))) continue;
    const row = transferRow(move, attempt);
    const hash = transaction(move.transactionHash);
    if (hash) {
      const key = movement(move.direction === 'deposit' ? 'DEPOSIT' : 'WITHDRAWAL', hash);
      if (transfers.has(key)) continue;
      transfers.set(key, row);
    }
    rows.set(row.id, row);
  }
  const seenActivity = new Set<string>();
  const reported = new Map<string, { hash: string; shares: bigint | null }>();
  for (const a of sources.activity) {
    const hash = transaction(a.transactionHash);
    if (!same(a.wallet, owner.wallet) || !hash) continue;
    const id = 'activity:' + activityKey(a);
    // A successful join keeps the operation or move as its row ID. Track
    // independent SDK identity first, including across overlapping pages.
    if (seenActivity.has(id)) continue;
    seenActivity.add(id);
    const condition = 'conditionId' in a ? a.conditionId : undefined;
    const question = 'title' in a ? a.title : undefined;
    const outcome = 'outcome' in a ? a.outcome : undefined;
    const asset = 'assetId' in a ? a.assetId : undefined;
    const type = String(a.type);
    if (a.type === 'TRADE' && !a.isCombo) {
      const slot = movement(type, hash, a.conditionId, a.assetId, a.side);
      const matches = txGroups.get(slot);
      if (matches) {
        const previous = reported.get(slot);
        const count = millionths(a.shares);
        reported.set(slot, { hash, shares: count === null || previous?.shares === null ? null :
          (previous?.shares ?? 0n) + count });
        for (const match of matches) match.question ??= a.title;
        continue;
      }
    }
    const redemption = redeemEvidence(a, owner.wallet) ?? undefined;
    const row = transfers.get(movement(type, hash));
    const item: HistoryRow = row ?? { id, title: a.type === 'TRADE' ? tradeTitle(a.side) :
      redemption ? 'Settlement' : type === 'DEPOSIT' ? 'Deposit' : type === 'WITHDRAWAL' ? 'Withdrawal' :
        type.replaceAll('_', ' '), status: 'Confirmed', fills: [] };
    item.transactionHash = hash;
    item.at = a.timestamp;
    item.amount = 'amount' in a ? a.amount : undefined;
    item.conditionId = condition;
    item.question = question;
    item.outcome = outcome;
    item.assetId ??= asset;
    if (redemption) {
      item.redemption = redemption;
      item.status = 'Settled';
    }
    if (a.type === 'TRADE') item.fills = [{ shares: a.shares, price: a.price, amount: a.amount,
      transactionHash: hash, at: a.timestamp, state: 'CONFIRMED' }];
    rows.set(item.id, item);
  }
  // A transaction may contain more than one maker allocation. Incomplete
  // allocations are context only until the independent trade pages catch up.
  for (const [slot, { hash, shares }] of reported) {
    const matches = [...txGroups.get(slot)!];
    const confirmed = confirmedShares(matches.flatMap(row => row.fills).filter(fill => fill.transactionHash === hash));
    if (confirmed === null || confirmed !== shares) {
      for (const match of matches) match.missingFills = true;
    }
  }
  joinClaims(rows, owner, sources);
  // CLOSED includes ordinary exits. Keep this non-cash context separate from
  // payouts and sales. It cannot prove a settlement, fill or claim.
  for (const p of sources.closed) {
    if (!same(p.wallet, owner.wallet) || p.status !== 'CLOSED') continue;
    const id = 'closed:' + closedKey(p);
    rows.set(id, { id, title: 'Position closed', status: 'Position summary', at: timestamp(p.lastEventAt),
      question: p.title, conditionId: p.conditionId, assetId: p.assetId, outcome: p.outcome, fills: [] });
  }
  const attempts = new Map<string, HistoryRow>();
  for (const row of rows.values()) if (row.attempt) attempts.set(row.attempt.id, row);
  for (const row of rows.values()) {
    const prior = row.attempt?.reviewedAfterId;
    if (prior) {
      const before = attempts.get(prior);
      if (!row.transfer || (row.transfer.direction === before?.transfer?.direction &&
        row.transfer.destination === before.transfer.destination)) link(rows, row, before);
    }
    if (row.attempt?.kind === 'cancel') link(rows, row, rows.get('order:' + row.orderId));
  }
  const items = [...rows.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { items, incomplete: !!sources.orders?.incomplete || stale || items.some(r => r.incomplete) };
}
