import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SecureClient } from '@polymarket/client';
import { AccessibilityInfo, AppState, findNodeHandle, type View } from 'react-native';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { usePolymarketPortfolioData } from '@/features/portfolio/polymarket/usePolymarketPortfolioData';
import { activityKey, buildTimeline, closedKey, evidenceDecimal, exactRedemption, historyTradeKey, type HistoryRow } from './activityTimeline';
import { createOperationGuard, operationKey, readOperationJournal, type ClaimRecord, type OperationOwner } from './operationGuard';
import { matchesOwner } from './operationRecovery';
import { fetchHistoryActivityPage, fetchHistoryClosedPage, fetchHistoryTradesPage, fetchOpenOrders } from './polymarket.api';
import { buildPolymarketActivityItems, historySource, type BuildPolymarketActivityItemsInput } from './polymarketActivityState';
import { usePolymarketUserStream } from './usePolymarketUserStream';
import { verifyMarket } from './position/readExposure';
import { inspectMarket } from './inspection';
import type { PolymarketInspectionTarget as Target } from './polymarket.navigation';
import { listenAlerts, loadAlerts } from './watchAlerts';
import { useWatchlist } from './WatchSave';
import { reads } from './Watchlist';
import { watchKey, watchRows } from './watchlistState';
import { sameUpdateTarget, useUpdatesDigest, type Fact, type Ports, type Source } from './updatesDigest';

type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined;
}
function records(value: unknown) {
  return Array.isArray(value) ? value.map(record).filter((v): v is RecordValue => !!v) : [];
}
function isTarget(value: unknown): value is Target {
  const t = record(value);
  return !!t && ['rootEventId', 'eventId', 'marketId', 'conditionId', 'assetId', 'side', 'version'].every(k => typeof t[k] === 'string' && !!t[k]);
}
function text(value: unknown) { return typeof value === 'string' && value.length ? value : undefined; }
function timestamp(value: unknown) {
  if (typeof value === 'number') return value < 100000000000 ? value * 1000 : value;
  return typeof value === 'string' ? Date.parse(value) : NaN;
}

const journal = createOperationGuard(AsyncStorage, () => false);

type History = { client: SecureClient; owner: OperationOwner; rows: Map<string, HistoryRow>; stale: boolean;
  disputes: Set<string>; pending: Set<string> };

function paymentKey(condition: string, hash: string) {
  return JSON.stringify([condition.toLowerCase(), hash.toLowerCase()]);
}

function awardKey(condition: string, asset: string) {
  return 'award:' + JSON.stringify([condition.toLowerCase(), asset]);
}

function disputedPayment(history: History, row: HistoryRow) {
  const attempt = row.attempt?.kind === 'claim' ? row.attempt : undefined;
  const hash = attempt?.transactionHash ?? row.redemption?.transactionHash;
  const condition = attempt?.subject ?? row.redemption?.conditionId;
  if (row.redemption && !attempt && row.target &&
      history.pending.has(awardKey(row.redemption.conditionId, row.target.assetId))) return true;
  return (!!attempt && history.pending.has('attempt:' + attempt.id)) || (!!hash && !!condition &&
    (history.disputes.has(paymentKey(condition, hash)) || history.pending.has(paymentKey(condition, hash))));
}

function verifiedOrderFills(row: HistoryRow) {
  return row.fills.filter(f => f.state === 'CONFIRMED' && f.tradeId && f.at && f.orderId === row.orderId);
}
type Selection = { history: History; key: string; row: HistoryRow; invokingReceipt?: string };

function positivePayout(gross: string) {
  return /^\d+(?:\.\d+)?$/.test(gross) && /[1-9]/.test(gross);
}

function venuePayout(row: HistoryRow) {
  return !!row.redemption && positivePayout(row.redemption.amount);
}

function awardPnl(leg: ClaimRecord['legs'][number]) {
  const units = (s: string) => {
    const [whole, fraction = ''] = s.split('.');
    return BigInt(whole + fraction.padEnd(6, '0'));
  };
  if (leg.basis == null) return undefined;
  const total = units(leg.gross) - units(leg.basis);
  const value = (total < 0n ? -total : total).toString().padStart(7, '0');
  return (total < 0n ? '-' : '') + evidenceDecimal(value.slice(0, -6) + '.' + value.slice(-6));
}

type PortfolioRead = ReturnType<typeof usePolymarketPortfolioData>;

function settlementRows(portfolio: PortfolioRead, owner: OperationOwner): HistoryRow[] {
  const snapshot = portfolio.portfolio;
  if (!snapshot || snapshot.address.toLowerCase() !== owner.wallet.toLowerCase() || !portfolio.positionsFresh) return [];
  const redeemablePositions = 'redeemablePositions' in snapshot ? snapshot.redeemablePositions : undefined;
  if (!Array.isArray(redeemablePositions)) return [];
  const input: BuildPolymarketActivityItemsInput = { positions: [], closedPositions: [], openOrders: [], redeemablePositions };
  return buildPolymarketActivityItems(input).flatMap((item): HistoryRow[] => {
    if (item.source !== 'redeemable' || item.status !== 'ready_to_collect' || !item.conditionId || !item.tokenId) return [];
    const id = 'settlement:' + JSON.stringify([item.conditionId.toLowerCase(), item.tokenId]);
    return [{ id, title: 'Settlement', status: 'Ready to collect', question: item.marketTitle,
      conditionId: item.conditionId, assetId: item.tokenId, outcome: item.outcome,
      fills: [] }];
  });
}

async function readHistory(history: History, signal: AbortSignal, portfolio: PortfolioRead) {
  const { client, owner } = history;
  const current = () => !signal.aborted && matchesOwner(client, owner);
  if (!current()) throw Error('Inactive history owner');
  const activity = historySource((cursor, abort) => fetchHistoryActivityPage(client, owner, cursor, abort), activityKey,
    (prior, next) => {
      if (prior.timestamp !== next.timestamp || ('amount' in prior && 'amount' in next &&
          evidenceDecimal(prior.amount) !== evidenceDecimal(next.amount))) throw Error('Inconsistent transaction');
      return prior;
    });
  const trades = historySource((cursor, abort) => fetchHistoryTradesPage(client, owner, cursor, abort), historyTradeKey,
    (prior, next) => {
      const terms = (trade: typeof prior) => JSON.stringify([trade.conditionId, trade.traderSide, trade.takerOrderId,
        trade.assetId, trade.side, evidenceDecimal(trade.price), evidenceDecimal(trade.size), trade.matchedAt,
        trade.makerOrders.map(m => [m.orderId, m.makerAddress, m.assetId, m.side,
          evidenceDecimal(m.price), evidenceDecimal(m.matchedAmount)]).sort()]);
      if (terms(prior) !== terms(next) || (prior.transactionHash && next.transactionHash &&
          prior.transactionHash !== next.transactionHash)) throw Error('Inconsistent trade');
      return { ...prior, status: next.status, transactionHash: next.transactionHash ?? prior.transactionHash };
    });
  const closed = historySource((cursor, abort) => fetchHistoryClosedPage(client, owner, cursor, abort), closedKey);
  const feeds = [activity, trades, closed];
  const stop = () => feeds.forEach(feed => feed.stop());
  signal.addEventListener('abort', stop, { once: true });
  let stale = false;
  let journalFailed = false;
  try {
    const [attempts, orders] = await Promise.all([
      readOperationJournal(AsyncStorage, owner).catch(() => { journalFailed = true; stale = true; return []; }),
      fetchOpenOrders(client, true).catch(() => { stale = true; return undefined; }),
      Promise.all(feeds.map(async feed => {
        await feed.refresh();
        while (current() && feed.snapshot().status === 'ready' && feed.snapshot().more) await feed.more();
      })),
    ]);
    if (!current()) throw Error('History owner changed');
    const inputs = { activity: activity.snapshot().items, trades: trades.snapshot().items,
      closed: closed.snapshot().items, orders, attempts, moves: [] };
    const timeline = buildTimeline(owner, inputs);
    // Exact venue matches have already been folded into the journal by buildTimeline.
    // Remaining redemption links for the same transaction require review.
    const byId = new Map(timeline.items.map(row => [row.id, row]));
    const conflicts = new Map<string, string>();
    const disputes = new Set(history.disputes);
    // A transaction ID can precede its hash. Until the journal identifies
    // the transaction, a venue credit for that exact award is ambiguous.
    const pending = journalFailed ? new Set(history.pending) : new Set<string>();
    for (const attempt of attempts) {
      if (attempt.kind !== 'claim' || attempt.state === 'failed' || attempt.state === 'prepared') continue;
      const credited = attempt.state === 'completed' && !!attempt.claim?.confirmedAt && !!attempt.claim.creditedAt;
      if (credited) continue;
      pending.add('attempt:' + attempt.id);
      if (attempt.transactionHash) {
        pending.add(paymentKey(attempt.subject, attempt.transactionHash));
      } else {
        for (const leg of attempt.claim?.legs ?? []) pending.add(awardKey(attempt.subject, leg.assetId));
        if (attempt.target) pending.add(awardKey(attempt.subject, attempt.target.assetId));
      }
    }
    for (const row of timeline.items) {
      const attempt = row.attempt;
      if (attempt?.kind !== 'claim' || !attempt.transactionHash) continue;
      const hash = attempt.transactionHash.toLowerCase();
      for (const id of row.related ?? []) {
        const redemption = byId.get(id)?.redemption;
        if (redemption && redemption.transactionHash.toLowerCase() === hash &&
            redemption.conditionId.toLowerCase() === attempt.subject.toLowerCase()) {
          disputes.add(paymentKey(attempt.subject, hash));
          conflicts.set(row.id, hash);
          conflicts.set(id, hash);
        }
      }
    }
    if (conflicts.size) stale = true;
    const awards = settlementRows(portfolio, owner);
    const awardIds = new Set(awards.map(row => row.id));
    // The timeline folds exact redemptions into their journal receipt. Keep the
    // original venue receipt addressable when it was seen before the journal.
    const retained = new Set(timeline.items.map(row => row.id));
    const joined = attempts.some(a => a.kind === 'claim')
      ? buildTimeline(owner, { ...inputs, attempts: [] }).items.filter(row => row.redemption && !retained.has(row.id)) : [];
    const joinedIds = new Set(joined.map(row => row.id));
    // Only a complete venue read with the exact reviewed legs can resolve a
    // previous contradiction. A missing transaction is never a resolution.
    const activityRead = activity.snapshot();
    const resolved = new Set<string>();
    if (!journalFailed && activityRead.status === 'ready' && !activityRead.capped && !activityRead.more) {
      for (const attempt of attempts) {
        if (attempt.kind !== 'claim' || !attempt.claim || !attempt.transactionHash) continue;
        const hash = attempt.transactionHash;
        const key = paymentKey(attempt.subject, hash);
        if (!disputes.has(key) || conflicts.has('attempt:' + attempt.id)) continue;
        const legs = joined.flatMap(row => row.redemption &&
          paymentKey(row.redemption.conditionId, row.redemption.transactionHash) === key ? [row.redemption] : []);
        if (!exactRedemption(legs, owner, hash, attempt.subject, attempt.claim)) continue;
        disputes.delete(key);
        resolved.add(key);
      }
    }
    for (const row of [...timeline.items, ...joined]) {
      const attempt = row.attempt?.kind === 'claim' ? row.attempt : undefined;
      const hash = attempt?.transactionHash ?? row.redemption?.transactionHash;
      const condition = attempt?.subject ?? row.redemption?.conditionId;
      if (hash && condition && disputes.has(paymentKey(condition, hash))) conflicts.set(row.id, hash.toLowerCase());
    }
    if (disputes.size) stale = true;
    if (portfolio.portfolio && portfolio.portfolio.address.toLowerCase() !== owner.wallet.toLowerCase()) stale = true;
    if (!portfolio.positionsFresh || portfolio.portfolio?.summary.totalsPartial) stale = true;
    stale ||= timeline.incomplete || feeds.some(feed => feed.snapshot().status !== 'ready' || feed.snapshot().capped);
    const facts: Fact[] = [];
    const rows = new Map<string, HistoryRow>();
    const links = new Map<string, Promise<Target | undefined>>();
    // One operation can collect both outcomes. Resolve each leg independently
    // and retain the operation's original receipt for the selected asset.
    const projected = timeline.items.flatMap((row): HistoryRow[] => {
      const attempt = row.attempt;
      if (attempt?.kind === 'cancel' && row.orderId) {
        const order = byId.get('order:' + row.orderId) ?? history.rows.get('order:' + row.orderId);
        if (order && !order.incomplete && order.orderId === row.orderId) {
          if ((row.assetId && row.assetId !== order.assetId) || (row.conditionId &&
              row.conditionId.toLowerCase() !== order.conditionId?.toLowerCase())) {
            stale = true;
            return [{ ...row, incomplete: true }];
          }
          return [{ ...row, conditionId: order.conditionId, assetId: order.assetId,
            target: row.target ?? order.target, question: order.question, outcome: order.outcome }];
        }
      }
      if (attempt?.kind !== 'claim' || !attempt.claim || row.incomplete) return [row];
      const selectedAsset = row.target?.assetId ?? attempt.claim.evidence?.assetId ?? row.assetId;
      return attempt.claim.legs.map(leg => {
        const selected = leg.assetId === selectedAsset;
        return { ...row, id: selected ? row.id : row.id + ':asset:' + leg.assetId,
          assetId: leg.assetId, outcome: leg.label, target: selected ? row.target : undefined,
          redemption: row.redemption?.outcomeIndex === leg.index ? row.redemption : undefined,
          amount: leg.gross, at: attempt.claim?.settledAt ?? undefined };
      });
    });
    for (const row of [...awards, ...projected, ...joined]) {
      if (!current()) throw Error('History owner changed');
      rows.set(row.id, row);
      const attempt = row.attempt;
      const claim = attempt?.kind === 'claim' ? attempt.claim : undefined;
      const fills = verifiedOrderFills(row);
      const cancellation = attempt?.kind === 'cancel' && attempt.state === 'completed';
      // A confirmed allocation identifies its order even after the order
      // leaves the open snapshot. It proves nothing about the remainder.
      const historyOrder = !row.order && !!row.orderId && row.id === 'order:' + row.orderId &&
        fills.length > 0 && !!orders && !orders.incomplete && orders.current?.() !== false;
      const orderActivity = !!row.orderId && !!row.at && (cancellation || historyOrder ||
        (!!row.order && !row.order.unverified && row.order.id === row.orderId &&
          row.order.status !== 'local-pending' && !row.orderId.startsWith('pending-')));
      if (row.missingFills) stale = true;
      if (row.incomplete || (!orderActivity && !awardIds.has(row.id) && !claim && !row.redemption && !(row.orderId && fills.length))) continue;
      const conditionId = row.conditionId;
      const leg = claim?.legs.find(part => part.assetId === row.assetId);
      const index = leg?.index ?? row.redemption?.outcomeIndex;
      const outcomeIndex = index === 0 || index === 1 ? index : undefined;
      if (!conditionId || (!row.assetId && outcomeIndex == null)) { stale = true; continue; }
      let target = row.target;
      if (!target) {
        const key = JSON.stringify([conditionId, row.assetId, outcomeIndex]);
        let pending = links.get(key);
        if (!pending) {
          pending = verifyMarket({ conditionId, heldAsset: row.assetId, outcomeIndex }, signal)
            .then(result => result?.link ?? undefined).catch(() => undefined);
          links.set(key, pending);
        }
        target = await pending;
      }
      if (!target || target.conditionId.toLowerCase() !== conditionId.toLowerCase() ||
          (row.assetId && target.assetId !== row.assetId)) { stale = true; continue; }
      const title = row.question ?? row.title;
      const base = { target, title, verified: true };
      const disputedCollection = conflicts.get(attempt?.kind === 'claim' ? 'attempt:' + attempt.id : row.id);
      const exact = { ...row, target, ...(disputedCollection && { status: 'Payment pending verification' }) };
      rows.set(row.id, exact);
      if (orderActivity && row.orderId && row.at) {
        const orderStatus = cancellation ? 'Cancellation completed' : historyOrder
          ? 'Fill confirmed · remaining order status unavailable' : row.status;
        const id = JSON.stringify(['order', row.orderId, orderStatus, cancellation ? attempt?.id : undefined]);
        facts.push({ ...base, kind: 'order', id, at: row.at, orderId: row.orderId, orderStatus,
          terminalOrder: cancellation, receiptId: row.id });
      }
      if (joinedIds.has(row.id)) {
        if (disputedCollection) continue;
        if (!venuePayout(row)) {
          rows.delete(row.id);
          continue;
        }
        // Keep the original venue receipt addressable after the journal joins it.
        const collection = projected.find(candidate => candidate.attempt?.kind === 'claim' &&
          candidate.attempt.transactionHash?.toLowerCase() === row.redemption?.transactionHash.toLowerCase() &&
          candidate.conditionId?.toLowerCase() === conditionId.toLowerCase() && candidate.assetId === target.assetId);
        const operation = collection?.attempt;
        const paidLeg = operation?.claim?.legs.find(part => part.assetId === target.assetId && positivePayout(part.gross));
        if (collection && paidLeg && operation?.state === 'completed' && operation.claim?.confirmedAt &&
            operation.claim.creditedAt && row.redemption && row.at &&
            row.redemption.wallet.toLowerCase() === owner.wallet.toLowerCase()) {
          rows.set(row.id, { ...exact, related: [collection.id] });
          const receipt = rows.get(collection.id);
          if (receipt) receipt.related = [...new Set([...(receipt.related ?? []), row.id])];
          const collectionId = row.redemption.transactionHash.toLowerCase();
          facts.push({ ...base, kind: 'claim', id: row.id, receiptId: row.id, at: row.at,
            claimId: collectionId, collectionId, settlementId: JSON.stringify([conditionId.toLowerCase(), target.assetId]) });
        }
        continue;
      }
      for (const fill of fills) {
        if (!row.orderId || !fill.tradeId || !fill.at) continue;
        const receiptId = JSON.stringify(['fill', row.orderId, fill.tradeId]);
        rows.set(receiptId, { ...exact, id: receiptId, at: fill.at, fills: [fill], gross: undefined,
          transactionHash: fill.transactionHash, related: [row.id] });
        facts.push({ ...base, kind: 'fill', id: fill.tradeId, orderId: row.orderId, receiptId,
          at: fill.at, size: fill.shares });
      }
      const settlementId = JSON.stringify([conditionId.toLowerCase(), target.assetId]);
      if (awardIds.has(row.id)) {
        facts.push({ ...base, id: row.id, receiptId: row.id, kind: 'settlement', settlementId, at: 0, settledAt: null });
      } else if (claim && leg && attempt?.kind === 'claim' && attempt.subject === conditionId.toLowerCase() &&
          leg.assetId === target.assetId) {
        const receiptId = 'settlement:' + settlementId;
        const existing = rows.get(receiptId);
        const settledAt = claim.settledAt ?? existing?.at;
        const completed = !disputedCollection && attempt.state === 'completed' && !!claim.confirmedAt && !!claim.creditedAt;
        const payable = positivePayout(leg.gross);
        const failed = attempt.state === 'failed';
        const unresolved = !failed && !completed && !disputedCollection;
        const pendingCollection = unresolved ? attempt.transactionHash?.toLowerCase() : undefined;
        const pendingAward = unresolved && !attempt.transactionHash && pending.has(awardKey(conditionId, target.assetId));
        if (failed && !disputedCollection) {
          // A failed collection leaves the award intact. Keep the attempt's
          // own receipt and transaction reference without recording a payout.
          rows.set(row.id, { ...exact, status: 'Claim failed', at: attempt.createdAt,
            transactionHash: undefined, redemption: undefined, amount: undefined,
            related: [...new Set([...(row.related ?? []), receiptId])] });
          facts.push({ ...base, kind: 'settlement', id: row.id, receiptId: row.id, settlementId,
            at: settledAt ?? 0, settledAt: settledAt ?? null, failedClaimId: attempt.id,
            failedCollection: attempt.transactionHash?.toLowerCase() });
        }
        if (settledAt || completed || existing || disputedCollection || pendingCollection || pendingAward || failed) {
          const related = [...new Set([...(existing?.related ?? []), ...((payable || failed) ? [row.id] : [])])];
          const laterCollection = failed && !disputedCollection && existing?.related?.some(id => {
            const other = rows.get(id)?.attempt;
            return other?.kind === 'claim' && other.createdAt > attempt.createdAt && other.state !== 'failed';
          });
          rows.set(receiptId, existing && laterCollection ? { ...existing, related } : {
            ...exact, id: receiptId, title: 'Settlement', at: settledAt,
            status: disputedCollection || pendingCollection || pendingAward ? 'Payment pending verification' : failed ? 'Claim failed' : 'Settled',
            transactionHash: undefined, redemption: undefined, amount: disputedCollection ? undefined : leg.gross,
            attempt: undefined, related });
          facts.push({ ...base, id: receiptId, receiptId, kind: 'settlement', settlementId,
            at: settledAt ?? 0, settledAt: settledAt ?? null, pnl: awardPnl(leg), zeroPayout: !payable,
            pendingCollection, pendingAward, pendingClaimId: unresolved ? attempt.id : undefined,
            disputedCollection, ...(disputedCollection ? { claimId: attempt.id } :
              attempt.transactionHash && resolved.has(paymentKey(conditionId, attempt.transactionHash))
                ? { collectionId: attempt.transactionHash.toLowerCase() } : {}) });
        }
        if (!payable && !failed) {
          rows.delete(row.id);
        } else if (payable && completed && claim.creditedAt) {
          facts.push({ ...base, id: attempt.id, kind: 'claim', at: claim.creditedAt,
            settlementId, claimId: attempt.id, receiptId: row.id,
            collectionId: attempt.transactionHash?.toLowerCase() ?? row.redemption?.transactionHash.toLowerCase() });
        }
      } else if (row.redemption && row.at && row.redemption.wallet.toLowerCase() === owner.wallet.toLowerCase()) {
        const receiptId = 'settlement:' + settlementId;
        const existing = rows.get(receiptId);
        // A redemption can settle a losing outcome without paying the wallet.
        // Its transaction time does not establish the market resolution time.
        if (disputedCollection) {
          rows.set(receiptId, { ...existing ?? exact, id: receiptId, title: 'Settlement',
            status: 'Payment pending verification', at: existing?.at, amount: undefined,
            transactionHash: undefined, redemption: undefined, attempt: undefined,
            related: [...new Set([...(existing?.related ?? []), row.id])] });
          facts.push({ ...base, kind: 'settlement', id: receiptId, receiptId, settlementId,
            at: existing?.at ?? 0, settledAt: existing?.at ?? null, disputedCollection });
          continue;
        }
        // Without the journal a venue payment may belong to a local claim
        // whose balance check has not completed. Preserve prior evidence only.
        if (pending.has(awardKey(conditionId, target.assetId))) {
          rows.delete(row.id);
          if (!journalFailed) {
            rows.set(receiptId, { ...existing ?? exact, id: receiptId, title: 'Settlement',
              status: 'Payment pending verification', at: existing?.at, amount: undefined,
              transactionHash: undefined, redemption: undefined, attempt: undefined,
              related: existing?.related ?? [] });
            facts.push({ ...base, kind: 'settlement', id: receiptId, receiptId, settlementId,
              at: existing?.at ?? 0, settledAt: existing?.at ?? null, pendingAward: true });
          }
          continue;
        }
        if (journalFailed || pending.has(paymentKey(conditionId, row.redemption.transactionHash))) {
          rows.delete(row.id);
          stale = true;
          continue;
        }
        const payable = venuePayout(row);
        const zeroPayout = evidenceDecimal(row.redemption.amount) === '0';
        rows.set(receiptId, { ...exact, id: receiptId, title: 'Settlement', status: 'Settled',
          at: existing?.at, transactionHash: undefined, redemption: undefined,
          related: payable ? [...new Set([...(existing?.related ?? []), row.id])] : [] });
        facts.push({ ...base, kind: 'settlement', id: receiptId, receiptId, at: existing?.at ?? 0,
          settledAt: existing?.at ?? null, settlementId, zeroPayout: payable ? false : zeroPayout || undefined });
        if (!payable) {
          rows.delete(row.id);
          if (!zeroPayout) stale = true;
          continue;
        }
        rows.set(row.id, { ...exact, related: [...new Set([...(row.related ?? []), receiptId])] });
        facts.push({ ...base, kind: 'claim', id: row.id, receiptId: row.id, at: row.at,
          claimId: row.redemption.transactionHash.toLowerCase(), collectionId: row.redemption.transactionHash.toLowerCase(), settlementId });
      }
    }
    if (!current()) throw Error('History owner changed');
    if (stale) {
      for (const [id, previous] of history.rows) {
        const next = rows.get(id);
        if (!previous.target || previous.incomplete || conflicts.has(id)) continue;
        if (!next || next.incomplete || !next.target || (next.missingFills && !previous.missingFills)) {
          if (next?.target && !sameUpdateTarget(next.target, previous.target)) continue;
          if (facts.some(f => f.kind === 'settlement' && (f.zeroPayout || f.disputedCollection) &&
              sameUpdateTarget(f.target, previous.target!) && (previous.redemption || previous.attempt?.kind === 'claim'))) continue;
          rows.set(id, previous);
        }
      }
    }
    history.disputes = disputes;
    history.pending = pending;
    for (const [id, row] of rows) {
      if (disputedPayment(history, row)) rows.delete(id);
    }
    history.rows = rows;
    history.stale = stale;
    return { facts, stale };
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}

export function useNativeUpdates(owner: string | null, nodes: Map<string, View>, manageAlerts: () => void) {
  const poly = usePolymarketWallet();
  const router = useRouter();
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => subscription.remove();
  }, []);
  const wallet = owner?.toLowerCase() ?? null;
  const signedIn = !!wallet && poly.signer?.descriptor.address.toLowerCase() === wallet;
  const trading = poly.tradingAddress?.toLowerCase();
  const client = poly.client;
  const eligible = signedIn && poly.isReady && poly.polygonAddress?.toLowerCase() === wallet && !!trading && !!client &&
    matchesOwner(client, { signer: wallet, wallet: trading });
  const active = focused && foreground && signedIn;
  const history = useMemo<History | null>(() => eligible && wallet && trading && client ? {
    client, owner: { signer: wallet, wallet: trading }, rows: new Map(), stale: true,
    disputes: new Set<string>(), pending: new Set<string>(),
  } : null, [eligible, wallet, trading, client]);
  const [selected, select] = useState<Selection>();
  const portfolio = usePolymarketPortfolioData({ poly, walletScopedKey: history ? operationKey(history.owner) : 'inactive',
    isEnabled: !!history, suspended: !active, accountOverview: true });
  const list = useWatchlist(signedIn ? wallet : null);
  const live = useRef({ history, list, poly, router, manageAlerts, portfolio });
  const notify = useRef<((event: unknown) => void) | undefined>(undefined);
  const invalidate = useRef<((source: Source) => void) | undefined>(undefined);
  const awaitingWatchRefresh = useRef(false);
  const reconcileActivity = useRef<(() => Promise<void>) | undefined>(undefined);
  useLayoutEffect(() => { live.current = { history, list, poly, router, manageAlerts, portfolio }; });
  useLayoutEffect(() => {
    select(undefined);
    return () => { history?.rows.clear(); history?.disputes.clear(); history?.pending.clear(); };
  }, [history]);
  const refreshHistory = useCallback(() => {
    if (history && live.current.history === history && matchesOwner(history.client, history.owner)) notify.current?.(null);
  }, [history]);
  const resyncHistory = useCallback(async () => {
    const reconcile = reconcileActivity.current;
    if (!history || live.current.history !== history || !matchesOwner(history.client, history.owner) || !reconcile) {
      throw Error('Trading wallet unavailable');
    }
    await reconcile();
    if (live.current.history !== history || !matchesOwner(history.client, history.owner)) throw Error('History owner changed');
  }, [history]);
  usePolymarketUserStream(active && history ? history.client : null, refreshHistory, resyncHistory);
  useEffect(() => {
    if (active && history && !portfolio.activityFreshness.loading) refreshHistory();
  }, [active, history, portfolio.portfolio, portfolio.positionsFresh, portfolio.activityFreshness.loading, refreshHistory]);
  useEffect(() => {
    if (!active || list.loading) return;
    awaitingWatchRefresh.current = false;
    invalidate.current?.('watching');
    invalidate.current?.('alerts');
  }, [active, wallet, list.loading, list.failed, list.items]);
  const ports = useMemo<Ports>(() => ({
    now: Date.now, store: AsyncStorage, accountScope: history ? operationKey(history.owner) : 'watching',
    restoreDisputes(entries) {
      if (!history || live.current.history !== history || !matchesOwner(history.client, history.owner)) return;
      for (const entry of entries) {
        for (const hash of entry.disputedCollections ?? []) {
          history.disputes.add(paymentKey(entry.target.conditionId, hash));
        }
      }
    },
    listen(account, cb, refresh, reconcile) {
      reconcileActivity.current = reconcile;
      notify.current = cb;
      invalidate.current = refresh;
      const unsubscribe = listenAlerts(account, () => refresh?.('alerts'));
      const stopJournal = history && journal.subscribe(history.owner, () => cb(null));
      return () => {
        stopJournal?.();
        unsubscribe();
        if (notify.current === cb) {
          notify.current = undefined;
          reconcileActivity.current = undefined;
          invalidate.current = undefined;
          awaitingWatchRefresh.current = false;
        }
      };
    },
    async read(account, source, signal) {
      const current = live.current;
      if (signal.aborted || current.poly.signer?.descriptor.address.toLowerCase() !== account) throw Error('Inactive wallet');
      if (source === 'activity') {
        if (!history) return [];
        if (current.history !== history || history.owner.signer !== account || !matchesOwner(history.client, history.owner)) throw Error('Trading wallet unavailable');
        return readHistory(history, signal, current.portfolio);
      }
      if (source === 'alerts') {
        const ledger = await loadAlerts(AsyncStorage, account);
        const facts = records(record(ledger)?.events).flatMap((event): Fact[] => {
          const target = event.target, id = text(event.id), title = text(event.title);
          const at = timestamp(event.at);
          if (!isTarget(target) || !id || !title || !Number.isFinite(at) || event.verified === false) return [];
          if (event.kind === 'closing') {
            const save = current.list.items?.find(item => item.kind === 'outcome' && sameUpdateTarget(item.target, target));
            if (!save || save.kind !== 'outcome') return [];
            return [{ id, at, title, target, kind: 'closing', verified: true, savedTarget: save.target, savedAt: save.at }];
          }
          return [{ id, at, title, target, kind: 'alert', verified: true }];
        });
        return { facts, stale: false, closing: ledger.closing };
      }
      if (awaitingWatchRefresh.current || current.list.loading || current.list.failed) throw Error('Saved markets unavailable');
      const saves = current.list.items ?? [];
      if (!saves.length) return [];
      const now = Date.now();
      const rows = await watchRows(saves, reads, signal, now, []);
      if (signal.aborted) throw Error('Saved market read cancelled');
      const stale = rows.some(row => row.stale);
      const facts = rows.flatMap((row): Fact[] => {
        if (row.stale) return [];
        const save = row.save;
        if (save.kind !== 'outcome' || save.target.roundSlug) return [];
        const base = { target: save.target, savedTarget: save.target, savedAt: save.at, title: save.title, verified: true };
        const key = watchKey(save) + ':' + save.at;
        if (row.final) return [{ ...base, kind: 'result', id: key + ':result', at: now }];
        const savePrice = save.baseline;
        if (typeof savePrice !== 'number' || typeof row.chance !== 'number') return [];
        return [{ ...base, kind: 'move', id: key + ':' + row.chance, at: now, savePrice, price: row.chance }];
      });
      return { facts, stale };
    },
    async resolve(target, signal) {
      const market = await inspectMarket(target, target.roundSlug);
      return !signal.aborted && market ? target : null;
    },
    async openReceipt(fact, key, signal, invokingReceipt) {
      if (!history || !fact.receiptId || signal.aborted || live.current.history !== history || !matchesOwner(history.client, history.owner)) return false;
      const cached = history.rows.get(fact.receiptId);
      if (!cached?.target || cached.incomplete || cached.id !== fact.receiptId ||
          !sameUpdateTarget(cached.target, fact.target) || (fact.orderId && cached.orderId !== fact.orderId) ||
          (fact.failedClaimId && (cached.attempt?.id !== fact.failedClaimId || cached.attempt.state !== 'failed')) ||
          (fact.kind === 'order' && !cached.order && cached.attempt?.kind !== 'cancel' && !verifiedOrderFills(cached).length) ||
          (fact.kind === 'fill' && !verifiedOrderFills(cached).some(fill => fill.tradeId === fact.id))) {
        // Destination recovery must not replace the independently reconciled
        // account snapshot or clear a dispute without updating the digest.
        const previous = history.rows;
        const lookup = { ...history, rows: new Map(previous), disputes: new Set(history.disputes), pending: new Set(history.pending) };
        await readHistory(lookup, signal, live.current.portfolio);
        if (signal.aborted || live.current.history !== history || !matchesOwner(history.client, history.owner)) return false;
        if (history.rows === previous) {
          const recovered = lookup.rows.get(fact.receiptId);
          if (recovered?.target && !recovered.incomplete && recovered.id === fact.receiptId &&
              sameUpdateTarget(recovered.target, fact.target) && (!fact.orderId || recovered.orderId === fact.orderId) &&
              !disputedPayment(history, recovered) && !disputedPayment(lookup, recovered)) {
            history.rows.set(fact.receiptId, recovered);
          }
          if (lookup.stale) history.stale = true;
          if (lookup.pending.size !== history.pending.size || [...lookup.pending].some(id => !history.pending.has(id)) ||
              lookup.disputes.size !== history.disputes.size || [...lookup.disputes].some(id => !history.disputes.has(id))) {
            invalidate.current?.('activity');
          }
        }
      }
      if (signal.aborted || live.current.history !== history || !matchesOwner(history.client, history.owner)) return false;
      const row = history.rows.get(fact.receiptId);
      if (!row?.target || row.id !== fact.receiptId || row.incomplete || disputedPayment(history, row) ||
          !sameUpdateTarget(row.target, fact.target)) return false;
      if (fact.orderId && row.orderId !== fact.orderId) return false;
      if (fact.failedClaimId && (row.attempt?.kind !== 'claim' || row.attempt.id !== fact.failedClaimId ||
          row.attempt.state !== 'failed' || row.attempt.subject !== fact.target.conditionId.toLowerCase() ||
          !row.attempt.claim?.legs.some(leg => leg.assetId === fact.target.assetId))) return false;
      if (fact.kind === 'order') {
        const cancellation = row.attempt?.kind === 'cancel' && row.attempt.state === 'completed';
        const exactOrder = !!fact.orderId && row.id === 'order:' + fact.orderId &&
          ((row.order?.id === fact.orderId && !row.order.unverified) || verifiedOrderFills(row).length > 0);
        if (!cancellation && !exactOrder) return false;
      }
      if (fact.kind === 'fill' && !row.fills.some(f => f.orderId === fact.orderId && f.tradeId === fact.id && f.state === 'CONFIRMED')) return false;
      if (fact.kind === 'claim' && fact.claimId) {
        if (row.status === 'Payment pending verification') return false;
        const local = row.attempt?.id === fact.claimId && row.attempt.state === 'completed' &&
          !!row.attempt.claim?.confirmedAt && !!row.attempt.claim.creditedAt &&
          row.attempt.claim.legs.some(leg => leg.assetId === fact.target.assetId && positivePayout(leg.gross));
        const venue = venuePayout(row) && row.redemption?.wallet.toLowerCase() === history.owner.wallet.toLowerCase() &&
          row.redemption.transactionHash.toLowerCase() === fact.claimId.toLowerCase() &&
          row.redemption.conditionId.toLowerCase() === fact.target.conditionId.toLowerCase();
        if (!local && !venue) return false;
      }
      select({ history, key, row, invokingReceipt });
      return true;
    },
    navigate({ href }) { live.current.router.push(href); },
    focus(key, receiptId) {
      requestAnimationFrame(() => {
        if (live.current.history !== history) return;
        const receiptNode = receiptId ? nodes.get(JSON.stringify([key, receiptId])) : undefined;
        const tag = findNodeHandle(receiptNode ?? nodes.get(key) ?? null);
        if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
      });
    },
    manageAlerts() { live.current.manageAlerts(); },
  }), [nodes, history]);
  const model = useUpdatesDigest(signedIn ? wallet : null, active, ports);
  const retry = model.retry;
  const selection = active && selected && selected.history === history && !disputedPayment(selected.history, selected.row) &&
    matchesOwner(selected.history.client, selected.history.owner) ? selected : undefined;
  useLayoutEffect(() => {
    if (selected && selected.history === history && disputedPayment(selected.history, selected.row)) {
      select(undefined);
      ports.focus(selected.key, selected.invokingReceipt);
    }
  }, [selected, history, ports, model.phase, model.rows]);
  const closeReceipt = () => {
    select(undefined);
    if (selection) ports.focus(selection.key, selection.invokingReceipt);
  };
  const item = selection && history?.rows.get(selection.row.id);
  const receipt = selection && history ? {
    owner: history.owner, client: history.client, item: item ?? selection.row,
    related: [...history.rows.values()].filter(row => item?.related?.includes(row.id)),
    select(row: HistoryRow) {
      if (live.current.history === history && history.rows.get(row.id) === row && !disputedPayment(history, row) &&
          matchesOwner(history.client, history.owner)) select({ ...selection, row });
    },
    stale: !item || history.stale || model.failedSources.includes('activity'),
    refresh: refreshHistory, close: closeReceipt,
  } : undefined;
  return { ...model, receipt, accountKey: JSON.stringify([signedIn ? wallet : null, ports.accountScope]), back() {
    if (!selection) return model.back();
    closeReceipt();
    return true;
  }, retry(scope?: 'sources' | 'destination') {
    const retrySources = scope === 'sources' || (scope === undefined && !model.missing);
    if (retrySources && model.failedSources.includes('activity') && history && !portfolio.positionsFresh) void portfolio.loadPortfolio();
    if (retrySources && model.failedSources.includes('watching') && list.failed) {
      if (model.failedSources.includes('activity')) refreshHistory();
      awaitingWatchRefresh.current = true;
      list.refresh();
      if (model.failedSources.includes('alerts')) invalidate.current?.('alerts');
      return;
    }
    retry(scope);
  } };
}
