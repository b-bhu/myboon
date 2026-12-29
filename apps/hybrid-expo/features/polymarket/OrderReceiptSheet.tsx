import type { SecureClient } from '@polymarket/client';
import { useFocusEffect, useRouter } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, AppState, findNodeHandle, Pressable, StyleSheet, Text, View } from 'react-native';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { semantic, tokens } from '@/theme';
import { client as publicClient } from './catalog/client';
import { assetId } from './catalog/model';
import { OrderReceiptDetail } from './components/PolymarketActivityDetailModal';
import { operationKey, type OperationAttempt, type OperationOwner } from './operationGuard';
import { matchesOwner } from './operationRecovery';
import { orderReceipt, type OrderEvidence, type OrderReceipt } from './orderReceipt';
import { fetchOrderEvidence } from './polymarket.api';
import { getPolymarketInspectionHref } from './polymarket.navigation';
import { receiptAttempts } from './polymarketActivityState';
import { ownedPositionHref } from './position/positionLink';
import { usePolymarketUserStream } from './usePolymarketUserStream';

type Account = { client: SecureClient; owner: OperationOwner };
type Entry = Account & { attempt: OperationAttempt };
type Props = Entry & { close(): void; onOpenOrder?: (id: string) => void };
const Show = createContext<((entry: Entry) => void) | null>(null);
export const useOrderReceipt = () => useContext(Show);

// The review sheet closes first. The receipt belongs to the same route, not
// to a live quote or the next selected outcome in a rotating market.
export function OrderReceiptScope({ children }: { children: ReactNode }) {
  const [entry, set] = useState<Entry>();
  const close = useCallback(() => set(undefined), []);
  return <Show.Provider value={set}>
    {children}
    {entry && <AfterOrder {...entry} close={close} />}
  </Show.Provider>;
}

function AfterOrder(props: Props) {
  const { close } = props;
  const { client, signer, tradingAddress } = usePolymarketWallet();
  const same = client === props.client && signer?.descriptor.address.toLowerCase() === props.owner.signer.toLowerCase() &&
    tradingAddress?.toLowerCase() === props.owner.wallet.toLowerCase();
  useLayoutEffect(() => { if (!same) close(); }, [same, close]);
  return same ? <OrderReceiptSheet {...props} /> : null;
}

export function OrderReceipts({ client, owner, rows }: Account & { rows: OperationAttempt[] }) {
  const [id, select] = useState<string>();
  const [count, more] = useState(4);
  const triggers = useRef(new Map<string, View>());
  const receipts = receiptAttempts(rows);
  const selected = id && receipts.find(row => row.id === id);
  const close = useCallback(() => {
    select(undefined);
    requestAnimationFrame(() => {
      const handle = findNodeHandle(id ? triggers.current.get(id) ?? null : null);
      if (handle != null) AccessibilityInfo.setAccessibilityFocus(handle);
    });
  }, [id]);
  if (!receipts.length || !matchesOwner(client, owner)) return null;
  return <View style={s.section}>
    <Text accessibilityRole="header" style={s.title}>Order receipts</Text>
    {receipts.slice(0, count).map(row => {
      const ref = row.orderId ?? row.id;
      const text = (row.kind === 'buy' ? 'Buy' : 'Sell') + '   Market ' + row.target!.marketId + '   ' +
        new Date(row.createdAt).toLocaleString();
      return <Pressable key={row.id} style={s.link} accessibilityRole="button"
        accessibilityLabel={'Open receipt ' + ref + ' ' + text} onPress={() => select(row.id)}
        ref={view => { if (view) triggers.current.set(row.id, view); else triggers.current.delete(row.id); }}>
        <Text style={s.text}>{text}</Text>
        <Text style={s.note} numberOfLines={1} ellipsizeMode="middle">{ref}</Text>
      </Pressable>;
    })}
    {count < receipts.length && <Pressable accessibilityRole="button" style={s.link} onPress={() => more(n => n + 8)}>
      <Text style={s.text}>More receipts</Text>
    </Pressable>}
    {!!selected && <OrderReceiptSheet owner={owner} client={client} attempt={selected} close={close} />}
  </View>;
}

async function marketFor(attempt: OperationAttempt, signal: AbortSignal) {
  const target = attempt.target!;
  const event = await publicClient.fetchEvent({ id: target.eventId }, { signal });
  const lines = event.markets.filter(m => m.id === target.marketId && m.version === target.version &&
    m.conditionId?.toLowerCase() === target.conditionId.toLowerCase() && assetId(m, target.side) === target.assetId);
  if (event.id !== target.eventId || (event.parentEventId ?? event.id) !== target.rootEventId ||
      (target.roundSlug && event.slug !== target.roundSlug) || lines.length !== 1) return;
  return { title: lines[0].question || event.title || 'Market ' + target.marketId,
    outcome: lines[0].outcomes[target.side].label };
}

export function OrderReceiptSheet(props: Props) {
  const { owner, attempt, client } = props;
  if (!matchesOwner(client, owner) || !attempt.target || !['buy', 'sell'].includes(attempt.kind)) return null;
  return <ReadReceipt key={JSON.stringify([operationKey(owner), attempt.id, attempt.orderId])} {...props} />;
}

function ReadReceipt({ owner, client, attempt, close, onOpenOrder }: Props) {
  const router = useRouter();
  const target = attempt.target!;
  const id = attempt.orderId;
  const [market, describe] = useState<OrderEvidence['market']>();
  const [receipt, show] = useState<OrderReceipt>(() => orderReceipt(attempt, owner));
  const [read, state] = useState<'loading' | 'failed' | 'ready'>('loading');
  const [active, focus] = useState(false);
  const [revision, retry] = useState(0);
  const refresh = useCallback(() => retry(n => n + 1), []);
  const hints = useRef({ canceled: false, matched: 0, ids: new Set<string>() });
  useFocusEffect(useCallback(() => {
    const update = () => focus(AppState.currentState === 'active');
    const listener = AppState.addEventListener('change', update);
    update();
    return () => { focus(false); listener.remove(); };
  }, []));

  // Private events invalidate, they do not book a fill. REST may still lag
  // behind a cancellation, a cumulative update or a new trade on reconnect.
  usePolymarketUserStream(active && id ? client : null, raw => {
    const event = raw as { type?: string; payload?: Record<string, unknown> };
    const p = event?.payload;
    if (!id || !p) return;
    if (event.type === 'order' && p.id === id) {
      if (p.orderEventType === 'CANCELLATION' || /^(?:CANCEL|EXPIRED$)/i.test(String(p.status))) hints.current.canceled = true;
      if (Number(p.sizeMatched) > hints.current.matched) hints.current.matched = Number(p.sizeMatched);
    } else if (event.type === 'trade' && (p.takerOrderId === id ||
        (Array.isArray(p.makerOrders) && p.makerOrders.some(m => m?.orderId === id)))) {
      if (typeof p.id === 'string') hints.current.ids.add(p.id);
    } else return;
    refresh();
  }, refresh);

  const { signer, wallet } = owner;
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    const account = { signer, wallet };
    const valid = () => !signal.aborted && matchesOwner(client, account);
    state('loading');
    void marketFor(attempt, signal).then(value => { if (valid() && value) describe(value); }).catch(() => {});
    void fetchOrderEvidence(client, account, attempt, signal).then(evidence => {
      if (!valid()) return;
      const hint = hints.current;
      const next = orderReceipt(attempt, account, evidence);
      const verified = new Set(next.fills.map(fill => fill.id));
      const stopped = next.remainder === 'canceled' || next.remainder === 'expired' || next.status === 'not_filled';
      if ((hint.canceled && !stopped) ||
          (hint.matched > (next.filled ?? 0)) || [...hint.ids].some(trade => !verified.has(trade))) {
        show({ status: 'pending', fills: [] });
      } else {
        if (stopped) hint.canceled = true;
        hint.matched = Math.max(hint.matched, next.filled ?? 0);
        for (const trade of verified) hint.ids.add(trade);
        show(next);
      }
      state('ready');
    }).catch(() => { if (valid()) state('failed'); });
    return () => controller.abort();
  }, [client, signer, wallet, active, revision, attempt]);

  useEffect(() => {
    if (active && id && read === 'ready' && ['submitted', 'pending'].includes(receipt.status)) {
      const timer = setTimeout(refresh, 10_000);
      return () => clearTimeout(timer);
    }
  }, [active, id, read, receipt.status, refresh]);

  if (!active || !matchesOwner(client, owner)) return null;
  const open = (go: () => void) => {
    if (!matchesOwner(client, owner)) return;
    close();
    go();
  };
  return <OrderReceiptDetail {...{ attempt, receipt, market, read, refresh, close }}
    marketLink={() => open(() => router.push(getPolymarketInspectionHref(target)))}
    positionLink={receipt.filled ? () => open(() => router.push(ownedPositionHref({
      proxyWallet: wallet, conditionId: target.conditionId, asset: target.assetId,
    }))) : undefined}
    orderLink={onOpenOrder && id && receipt.remainder === 'resting' ?
      () => open(() => onOpenOrder(id)) : undefined} />;
}

const s = StyleSheet.create({
  section: { padding: tokens.spacing.md },
  title: { color: semantic.text.primary, fontWeight: '800', fontSize: tokens.fontSize.md },
  link: { paddingVertical: tokens.spacing.sm, minHeight: 48, justifyContent: 'center' },
  text: { color: tokens.colors.accent, fontWeight: '600' },
  note: { color: semantic.text.dim, fontSize: tokens.fontSize.sm },
});
