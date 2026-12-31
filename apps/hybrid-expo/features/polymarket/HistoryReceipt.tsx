import type { SecureClient } from '@polymarket/client';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { semantic, tokens } from '@/theme';
import type { HistoryRow } from './activityTimeline';
import { sameTarget } from './accessReturn';
import type { OperationAttempt, OperationOwner } from './operationGuard';
import { matchesOwner } from './operationRecovery';
import { OrderReceiptSheet } from './OrderReceiptSheet';
import { getPolymarketInspectionHref, type PolymarketInspectionTarget } from './polymarket.navigation';
import { ownedPositionHref } from './position/positionLink';
import { verifyMarket } from './position/readExposure';

type Props = {
  client: SecureClient; owner: OperationOwner; item: HistoryRow; related: HistoryRow[];
  select(item: HistoryRow): void; close(): void; onOpenOrder?(id: string): void;
  stale: boolean; refresh(): void;
};
const when = (at?: number) => at == null ? 'Date unavailable' : new Date(at).toLocaleString();

function Action({ label, press }: { label: string; press(): void }) {
  return <Pressable style={s.button} accessibilityRole="button" accessibilityLabel={label} onPress={press}>
    <Text style={s.action}>{label}</Text>
  </Pressable>;
}

function Line({ label, value }: { label: string; value?: string }) {
  return <View style={s.line}><Text style={s.label}>{label}</Text><Text selectable style={s.text}>{value ?? 'Unavailable'}</Text></View>;
}

// Venue rows placed elsewhere can be inspected via the same receipt reader.
// This is a read reference only. It is never written to the operation guard.
function reference(row: HistoryRow, target: PolymarketInspectionTarget): OperationAttempt | undefined {
  const prior = row.attempt;
  if (prior?.kind === 'buy' || prior?.kind === 'sell') return prior;
  if (!row.orderId || !row.at || !['Buy', 'Sale'].includes(row.title)) return;
  return { id: row.id, orderId: row.orderId, createdAt: row.order?.created_at ?? row.at,
    kind: row.title === 'Buy' ? 'buy' : 'sell', state: 'accepted', target,
    subject: target.conditionId.toLowerCase() + ':' + target.assetId };
}

export function HistoryReceipt({ item, owner, client, select, close, related, onOpenOrder, refresh, stale }: Props) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [expanded, expand] = useState(false);
  const [receipt, inspect] = useState<OperationAttempt>();
  const [retry, check] = useState(0);
  const [openError, error] = useState(false);
  const { conditionId, assetId, order, transfer, attempt, redemption } = item;
  const index = redemption?.outcomeIndex;
  const [selection, resolve] = useState<Awaited<ReturnType<typeof verifyMarket>>>();
  const possible = !!conditionId && (!!assetId || index === 0 || index === 1);
  useEffect(() => {
    if (!possible || !conditionId || item.target) return;
    const request = new AbortController();
    resolve(undefined);
    void verifyMarket({ conditionId, heldAsset: assetId, outcomeIndex: index === 0 || index === 1 ? index : undefined },
      request.signal).then(link => { if (!request.signal.aborted) resolve(link); })
      .catch(() => { if (!request.signal.aborted) resolve(null); });
    return () => request.abort();
  }, [conditionId, assetId, possible, item.target, index, retry]);
  const target = item.target ?? selection?.link;
  const valid = () => matchesOwner(client, owner);
  if (!valid()) return null;
  if (receipt && receipt.target && target && sameTarget(receipt.target, target)) {
    return <OrderReceiptSheet {...{ client, owner, attempt: receipt, onOpenOrder, close }} recoveryOnly={!onOpenOrder} />;
  }
  const ref = target && !item.incomplete ? reference(item, target) : null;
  const go = (destination: ReturnType<typeof getPolymarketInspectionHref> | ReturnType<typeof ownedPositionHref>) => {
    if (!valid()) return;
    close();
    router.push(destination);
  };
  const txs = new Set([item.transactionHash, ...item.fills.filter(f => f.state === 'CONFIRMED').map(f => f.transactionHash)]);
  // A transfer may have a transaction reference before the bridge confirms.
  // Display the reference, but link only confirmed transactions.
  if (transfer?.phase === 'credited') txs.add(transfer.transactionHash ?? undefined);
  const confirmed = [...txs].filter((hash): hash is string => !!hash && /^0x[\da-f]{64}$/i.test(hash));
  return <Modal transparent visible animationType="slide" onRequestClose={close}>
    <View style={s.backdrop}>
      <Pressable accessible={false} style={{ flex: 1 }} onPress={close} />
      <View accessibilityViewIsModal style={[s.sheet, { paddingBottom: insets.bottom + 12 }]}>
        <View style={s.line}>
          <Text accessibilityRole="header" style={s.title}>{item.title}</Text>
          <Action label="Close receipt" press={close} />
        </View>
        <ScrollView contentContainerStyle={s.body}>
          <Text style={s.text}>{item.status}</Text>
          <Text style={s.label}>{when(item.at)}</Text>
          {!!(item.question || selection) && <Text style={s.text}>{item.question || selection?.line.question}</Text>}
          {!!(item.outcome || selection) && <Text style={s.text}>{item.outcome || selection?.label}</Text>}
          {stale && <Text style={s.label} accessibilityLiveRegion="polite">History is incomplete. Last verified details shown.</Text>}
          {transfer?.sourceDebitRisk && <Text style={s.label}>The source was debited. A refund has not been verified.</Text>}
          <View style={s.details}>
            {item.amount != null && <Line label="Reported amount" value={item.amount + ' pUSD'} />}
            {attempt?.claim && <>
              {!!attempt.claim.settledAt && <Line label="Settled" value={when(attempt.claim.settledAt)} />}
              {attempt.claim.legs.map(leg => <Line key={leg.assetId} label={leg.label + ' / ' + leg.shares + ' shares'}
                value={leg.gross + ' pUSD gross'} />)}
              {attempt.transactionId && <Line label="Collection reference" value={attempt.transactionId} />}
              {attempt.transactionHash && !attempt.claim.confirmedAt &&
                <Line label="Submitted transaction" value={attempt.transactionHash} />}
              {!!attempt.claim.confirmedAt && <Line label="Confirmation verified" value={when(attempt.claim.confirmedAt)} />}
              {!!attempt.claim.creditedAt && <Line label="Balance verified" value={when(attempt.claim.creditedAt)} />}
            </>}
            {transfer && <Line label="Transfer requested" value={transfer.source + ' ' + transfer.sourceUnit} />}
            {order && <Line label="Matched shares" value={order.size_matched + ' of ' + order.original_size} />}
            {item.gross != null && <Line label={item.missingFills ? 'Verified fills before fees' : 'Before fees'}
              value={item.gross + ' pUSD'} />}
            {item.missingFills && <Text style={s.label}>Some execution details are missing. Check the order receipt.</Text>}
            <Pressable style={s.button} accessibilityRole="button" accessibilityLabel="Receipt details"
              accessibilityState={{ expanded }} onPress={() => expand(!expanded)}>
              <Text style={s.action}>{expanded ? 'Hide details' : 'Show details'}</Text>
            </Pressable>
            {expanded && <>
              {attempt && <><Line label="Attempt" value={attempt.id} /><Line label="Started" value={when(attempt.createdAt)} /></>}
              {item.orderId && <Line label="Order" value={item.orderId} />}
              {order && <>
                <Line label="Placed" value={when(order.created_at)} />
                <Line label={order.order_type + ' price'} value={order.price + ' pUSD'} />
                <Line label="Original shares" value={order.original_size} />
              </>}
              {item.fills.map((fill, i) => <View key={fill.tradeId ?? i} style={s.fill}>
                <Line label={fill.state} value={when(fill.at)} />
                <Line label={fill.state === 'CONFIRMED' ? 'Execution' : 'Reported terms'}
                  value={fill.shares + ' shares at ' + fill.price + ' pUSD'} />
                {fill.tradeId && <Line label="Trade" value={fill.tradeId} />}
              </View>)}
              {transfer && <>
                <Line label="Transfer" value={transfer.id} />
                <Line label="Received" value={transfer.phase === 'credited' && transfer.received != null
                  ? transfer.received + ' ' + transfer.receivedUnit : undefined} />
                {transfer.signature && <Line label="Solana signature" value={transfer.signature} />}
                {transfer.transactionId && <Line label="Transfer transaction" value={transfer.transactionId} />}
                {transfer.transactionHash && <Line label="Polygon reference" value={transfer.transactionHash} />}
              </>}
              <Line label="Actual fee" />
              {conditionId && <Line label="Condition" value={conditionId} />}
              {assetId && <Line label="Outcome asset" value={assetId} />}
              {confirmed.map(hash => <Line key={hash} label="Polygon transaction" value={hash} />)}
            </>}
          </View>
          {!!conditionId && !target && <>
            <Text style={s.label}>{possible && selection === undefined ? 'Checking the market…' :
              'Exact outcome link unavailable.'}</Text>
            {possible && selection === null && <Action label="Retry market link" press={() => check(n => n + 1)} />}
          </>}
          {!!ref && <Action label="View order receipt" press={() => { if (valid()) inspect(ref); }} />}
          {item.orderId && item.order && onOpenOrder && <Action label="View order" press={() => {
            if (valid()) { close(); onOpenOrder(item.orderId!); }
          }} />}
          {target && <>
            <Action label="View total position" press={() => go(ownedPositionHref({
              conditionId: target.conditionId, asset: target.assetId, proxyWallet: owner.wallet,
            }))} />
            <Action label="View market" press={() => go(getPolymarketInspectionHref(target))} />
          </>}
          {confirmed.map((hash, i) => <Action key={hash} label={'View confirmed transaction' +
            (confirmed.length > 1 ? ' ' + (i + 1) : '')} press={() => {
              if (valid()) void Linking.openURL('https://polygonscan.com/tx/' + hash).catch(() => error(true));
            }} />)}
          {transfer?.phase === 'credited' && transfer.direction === 'deposit' && transfer.signature &&
            /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(transfer.signature) &&
            <Action label="View Solana transaction" press={() => {
              if (valid()) void Linking.openURL('https://solscan.io/tx/' + transfer.signature).catch(() => error(true));
            }} />}
          {openError && <Text accessibilityRole="alert" style={s.label}>Couldn’t open the explorer. Copy the transaction from details.</Text>}
          {related.map(r => <Action key={r.id} label={['Related', r.title, r.status, when(r.at)].join(' ')}
            press={() => { if (valid()) select(r); }} />)}
          <Action label="Refresh history" press={refresh} />
        </ScrollView>
      </View>
    </View>
  </Modal>;
}

const s = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: { maxHeight: '92%', backgroundColor: semantic.background.screen, borderTopLeftRadius: 18,
    borderTopRightRadius: 18, paddingHorizontal: tokens.spacing.lg, paddingTop: 12 },
  body: { gap: 6 },
  button: { minHeight: 48, justifyContent: 'center' },
  line: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6, alignItems: 'center' },
  details: { backgroundColor: semantic.background.lift, borderRadius: 12, gap: 12, padding: 14, marginVertical: 8 },
  fill: { gap: 4 },
  title: { color: semantic.text.primary, fontWeight: '800', fontSize: 20 },
  text: { color: semantic.text.primary, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  label: { color: semantic.text.dim, fontSize: 14 },
  action: { color: tokens.colors.accent, fontSize: 16, fontWeight: '600' },
});
