import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SecureClient } from '@polymarket/client';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, findNodeHandle, StyleSheet, Text, View } from 'react-native';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { semantic } from '@/theme';
import { activityKey, buildTimeline, closedKey, evidenceDecimal, historyTradeKey, type HistoryRow } from './activityTimeline';
import { HistoryActionRow } from './components/PolymarketActivityRow';
import { HistoryReceipt } from './HistoryReceipt';
import { loadTransferEvidence } from './moveTransfer';
import { CheckAction, useOperations } from './OperationConfirm';
import { operationKey, type OperationOwner } from './operationGuard';
import { matchesOwner } from './operationRecovery';
import { fetchHistoryActivityPage, fetchHistoryClosedPage, fetchHistoryTradesPage, fetchOpenOrders } from './polymarket.api';
import { historySource } from './polymarketActivityState';
import { usePolymarketUserStream } from './usePolymarketUserStream';

type Props = {
  client: SecureClient; owner: OperationOwner; solana: string | null; onOpenOrder?(id: string): void;
  refreshing?: boolean;
};
function sources(client: SecureClient, owner: OperationOwner, solana: string | null) {
  const activity = historySource((cursor, signal) => fetchHistoryActivityPage(client, owner, cursor, signal), activityKey,
    (prior, next) => {
      if (prior.timestamp !== next.timestamp || ('amount' in prior && 'amount' in next &&
          evidenceDecimal(prior.amount) !== evidenceDecimal(next.amount))) {
        throw Error('Inconsistent transaction');
      }
      return prior;
    });
  const fills = historySource((cursor, signal) => fetchHistoryTradesPage(client, owner, cursor, signal),
    historyTradeKey, (prior, next) => {
      // A status or transaction reference can advance. Execution terms cannot.
      const legs = (trade: typeof prior) => JSON.stringify([trade.conditionId, trade.traderSide, trade.takerOrderId,
        trade.assetId, trade.side, evidenceDecimal(trade.price), evidenceDecimal(trade.size), trade.matchedAt,
        trade.makerOrders.map(m => [m.orderId, m.makerAddress, m.assetId, m.side,
          evidenceDecimal(m.price), evidenceDecimal(m.matchedAmount)]).sort()]);
      if (legs(prior) !== legs(next) || (prior.transactionHash && next.transactionHash &&
          prior.transactionHash !== next.transactionHash)) throw Error('Inconsistent trade');
      return { ...prior, status: next.status, transactionHash: next.transactionHash ?? prior.transactionHash };
    });
  const closed = historySource((cursor, signal) => fetchHistoryClosedPage(client, owner, cursor, signal), closedKey);
  const orders = historySource(async () => ({ items: [await fetchOpenOrders(client, true)], hasMore: false }), () => 'orders');
  const moves = historySource(async () => {
    const items = solana ? await loadTransferEvidence(AsyncStorage, owner, solana) : [];
    if (items.some(move => !Number.isSafeInteger(move.createdAt) || !Number.isFinite(move.source) ||
      (move.direction === 'withdraw' ? move.destination !== solana : move.direction !== 'deposit' ||
        move.destination?.toLowerCase() !== owner.wallet.toLowerCase()))) throw Error('Inconsistent transfer owner');
    return { items, hasMore: false };
  }, move => move.id, (prior, next) => {
    if (prior.attemptId !== next.attemptId || prior.direction !== next.direction ||
        prior.source !== next.source || prior.sourceUnit !== next.sourceUnit || prior.createdAt !== next.createdAt ||
        (prior.received != null && next.received !== prior.received)) throw Error('Inconsistent transfer');
    return next;
  });
  return { activity, fills, closed, orders, moves };
}
function useSource<T>(source: ReturnType<typeof historySource<T>>, name: string) {
  const snapshot = useSyncExternalStore(source.subscribe, source.snapshot);
  return { ...snapshot, source, name };
}

/** The Wallet gates this component. A client replacement drops every cursor
 * and receipt immediately, even on a switch back to a previously used owner. */
export function HistoryFeed(props: Props) {
  const { client, owner, solana } = props;
  const key = JSON.stringify([operationKey(owner), solana]);
  if (!matchesOwner(client, owner)) return <Text style={s.note}>History unavailable for this account.</Text>;
  return <AccountHistory key={key} {...props} />;
}

function AccountHistory({ client, owner, solana, refreshing, onOpenOrder }: Props) {
  const { signer, wallet } = owner;
  const feeds = useMemo(() => sources(client, { signer, wallet }, solana), [client, signer, wallet, solana]);
  const activity = useSource(feeds.activity, 'transactions');
  const fills = useSource(feeds.fills, 'trade fills');
  const closed = useSource(feeds.closed, 'closed positions');
  const orders = useSource(feeds.orders, 'orders');
  const moves = useSource(feeds.moves, 'transfers');
  const journal = useOperations(owner);
  const [selected, select] = useState<{ client: SecureClient; row: HistoryRow }>();
  const [count, show] = useState(25);
  const triggers = useRef(new Map<string, View>());
  const [active, focus] = useState(false);
  const refresh = useCallback(() => {
    if (matchesOwner(client, { signer, wallet })) Object.values(feeds).forEach(source => { void source.refresh(); });
  }, [client, signer, wallet, feeds]);
  useFocusEffect(useCallback(() => {
    focus(true);
    return () => { focus(false); Object.values(feeds).forEach(source => source.stop()); };
  }, [feeds]));
  useFocusedAppStateInterval(refresh, 60_000, { runImmediately: true, resetKey: feeds });
  useFocusEffect(useCallback(() => {
    if (refreshing) refresh();
  }, [refreshing, refresh]));
  usePolymarketUserStream(active ? client : null, refresh, refresh);

  const list = [activity, fills, closed, orders, moves];
  const failed = list.filter(source => source.status === 'failed');
  const loading = list.some(source => source.status === 'initial' || source.status === 'loading') ||
    (!journal.rows && !journal.error);
  const timeline = buildTimeline(owner, {
    activity: activity.items, trades: fills.items, closed: closed.items,
    orders: orders.items[0], moves: moves.items, attempts: journal.rows ?? [],
  });
  const items = timeline.items;
  const details = selected?.client === client ? selected.row : null;
  const current = details && items.find(item => item.id === details.id);
  const stale = !!failed.length || !!journal.error || timeline.incomplete;
  const capped = list.some(source => source.capped);
  const choose = (row: HistoryRow) => {
    if (active && matchesOwner(client, owner)) select({ client, row });
  };
  const close = () => {
    select(undefined);
    const node = details && triggers.current.get(details.id);
    if (node) requestAnimationFrame(() => {
      const handle = findNodeHandle(node);
      if (handle != null) AccessibilityInfo.setAccessibilityFocus(handle);
    });
  };
  if (!matchesOwner(client, owner)) return null;
  return <View style={s.list}>
    <Text accessibilityRole="header" style={s.heading}>History</Text>
    {loading && <Text accessibilityLiveRegion="polite" style={s.note}>
      {items.length ? 'Refreshing history…' : 'Loading history…'}</Text>}
    {stale && <Text accessibilityLiveRegion="polite" style={s.note}>{items.length
      ? 'History is incomplete. Earlier results may be stale.' : 'Couldn’t verify your full history.'}</Text>}
    {failed.map(({ name, source }) => <CheckAction key={name} label={'Retry ' + name} onPress={source.retry} />)}
    {journal.error && <CheckAction label="Retry saved receipts" onPress={journal.retry} />}
    {timeline.incomplete && orders.status === 'ready' &&
      <CheckAction label="Retry order verification" onPress={orders.source.refresh} />}
    {!solana && <Text style={s.note}>Connect the original Solana wallet to see local transfer receipts.</Text>}
    {list.filter(source => source.capped).map(({ name }) => <Text key={name} style={s.note}>
      Polymarket’s history limit was reached for {name}. Older entries may be missing.</Text>)}
    {!loading && !items.length && !stale && !capped && <Text style={s.note}>No activity reported yet.</Text>}
    {!!items.length && <Text style={s.note}>Trade prices are before fees. Transfers on this device may lack a matching transaction.</Text>}
    {items.slice(0, count).map(row => <HistoryActionRow key={row.id} item={row} onPress={() => choose(row)}
      trigger={ref => { if (ref) triggers.current.set(row.id, ref); else triggers.current.delete(row.id); }} />)}
    {items.length > count && <CheckAction label="Show more activity" onPress={() => show(n => n + 25)} />}
    {list.filter(source => source.more && source.status === 'ready').map(({ name, source }) =>
      <CheckAction key={name} label={'Load older ' + name} onPress={source.more} />)}
    {!loading && <CheckAction label="Refresh history" onPress={refresh} />}
    {active && details && <HistoryReceipt key={details.id} client={client} owner={owner}
      item={current ?? details} stale={!current || stale} select={choose} onOpenOrder={onOpenOrder}
      close={close} refresh={refresh} related={items.filter(row => current?.related?.includes(row.id))} />}
  </View>;
}

const s = StyleSheet.create({
  list: { gap: 6, paddingVertical: 12 },
  heading: { color: semantic.text.primary, fontWeight: '700', fontSize: 18 },
  note: { color: semantic.text.dim, fontSize: 14, lineHeight: 19 },
});
