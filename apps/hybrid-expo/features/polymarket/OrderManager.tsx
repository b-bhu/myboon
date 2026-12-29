import type { SecureClient } from '@polymarket/client';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { AccessibilityInfo, AppState, findNodeHandle, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { ActionTray } from '@/components/ui/ActionTray';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { semantic, tokens } from '@/theme';
import { personalRows, readActivityEvents, type PersonalItem } from './catalog/personalActivity';
import { CheckAction, OperationConfirm, operationsEnabled, useOperations } from './OperationConfirm';
import { latestAttempt, operationKey, type OperationAttempt, type OperationOwner } from './operationGuard';
import { matchesOwner } from './operationRecovery';
import {
  cancelIntent, checkCancel, dispatchCancel, disposition, executable, remaining, terminal, type OrderSnapshot,
} from './orderLifecycle';
import { orderReceipt, type OrderReceipt } from './orderReceipt';
import { cancelOrder, fetchOpenOrder, fetchOpenOrders, fetchOrderEvidence, type OpenOrder } from './polymarket.api';
import { getPolymarketInspectionHref, type PolymarketInspectionTarget } from './polymarket.navigation';
import { usePolymarketUserStream } from './usePolymarketUserStream';

type Account = { client: SecureClient; owner: OperationOwner };
type Scope = Account & {
  orderId?: string; conditionId?: string; assetId?: string; conditions?: string[];
};
type Props = Scope & {
  close(): void; changed?(): void;
  restoreFocusRef?: RefObject<View | null>;
};
type Label = { title: string; label: string; target: PolymarketInspectionTarget };
const cents = (price: number) => Number((price * 100).toFixed(6)) + '¢';
const terms = (row: OpenOrder) => (row.side === 'BUY' ? 'Buy ' : 'Sell ') + row.outcome +
  ' at ' + cents(Number(row.price)) + '   ' + row.order_type;

// Reuse the catalog's batched condition → event → exact asset validation.
// Only public condition IDs are sent, never order IDs or balances.
export function useOrderLabels(rows: OpenOrder[]) {
  const key = JSON.stringify(rows.map(row => [row.id, row.market, row.asset_id]));
  const [labels, set] = useState<{ key: string; value: Map<string, Label> }>();
  useEffect(() => {
    if (key === '[]') return;
    const controller = new AbortController();
    const items: PersonalItem[] = JSON.parse(key).map(([id, condition, asset]: string[]) =>
      ({ key: id, condition, asset, kind: 'Open orders', hint: '' }));
    void readActivityEvents(items, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      const value = new Map<string, Label>();
      for (const row of personalRows(items, 'Discover', data).rows) {
        value.set(row.key, { ...row, title: row.title || row.condition });
      }
      set({ key, value });
    }).catch(() => {}); // The exact venue ID is still available for review.
    return () => controller.abort();
  }, [key]);
  return labels?.key === key ? labels.value : undefined;
}

export function OrderLink({ label = 'Open orders', hidden, style, onClose, ...scope }: Scope & {
  label?: string; hidden?: boolean; style?: StyleProp<ViewStyle>; onClose?(): void;
}) {
  const [open, show] = useState(false);
  const ref = useRef<View>(null);
  return <>
    {!hidden && <Pressable ref={ref} accessibilityRole="button" accessibilityLabel={label} style={[s.link, style]} onPress={() => show(true)}>
      <Text style={s.gold}>{label}</Text>
    </Pressable>}
    {open && <OrderManager {...scope} restoreFocusRef={ref} close={() => {
      show(false);
      onClose?.();
      requestAnimationFrame(() => {
        const handle = findNodeHandle(ref.current);
        if (handle != null) AccessibilityInfo.setAccessibilityFocus(handle);
      });
    }} />}
  </>;
}

export function MarketOrders({ conditions, label }: { conditions: (string | null | undefined)[]; label?: string }) {
  const { client, tradingAddress: wallet, signer } = usePolymarketWallet();
  const who = signer?.descriptor.address;
  const ids = conditions.flatMap(id => id ? [id.toLowerCase()] : []);
  if (!client || !wallet || !who || !ids.length) return null;
  const owner = { signer: who, wallet };
  return matchesOwner(client, owner) ? <OrderLink key={operationKey(owner)} {...{ owner, client, conditions: ids, label }} /> : null;
}

export function OrderManager(props: Props) {
  if (!matchesOwner(props.client, props.owner)) return null;
  return <Orders key={JSON.stringify([operationKey(props.owner), props.orderId, props.assetId, props.conditionId, props.conditions])}
    {...props} />;
}

function Orders({ orderId, conditionId, conditions, assetId, client, owner, close, changed, restoreFocusRef }: Props) {
  const [id, select] = useState(orderId);
  const [snapshot, set] = useState<{ client: SecureClient; rows: OrderSnapshot }>();
  const [read, state] = useState<'loading' | 'failed' | 'ready'>('loading');
  const [active, focus] = useState(false);
  const [revision, reset] = useState(0);
  const refresh = useCallback(() => { state('loading'); reset(n => n + 1); }, []);
  const { signer, wallet } = owner;
  useFocusEffect(useCallback(() => {
    const update = (status: string) => {
      const foreground = status === 'active';
      focus(foreground);
      if (foreground) refresh();
    };
    update(AppState.currentState);
    const sub = AppState.addEventListener('change', update);
    return () => { sub.remove(); focus(false); };
  }, [refresh]));
  usePolymarketUserStream(active ? client : null, refresh, refresh);
  useEffect(() => {
    if (!active) return;
    let current = true;
    const valid = () => current && matchesOwner(client, { signer, wallet });
    void fetchOpenOrders(client, true).then(rows => {
      if (valid()) { set({ client, rows }); state('ready'); }
    }).catch(() => { if (valid()) state('failed'); });
    return () => { current = false; };
  }, [client, signer, wallet, active, revision]);
  useEffect(() => {
    if (!active || read !== 'ready') return;
    const timer = setTimeout(refresh, 15_000);
    return () => clearTimeout(timer);
  }, [active, read, refresh]);

  const rows = snapshot?.client === client ? snapshot.rows : undefined;
  const visible = [...rows ?? [], ...rows?.closedOrders ?? []].filter(row =>
    (!conditionId || row.market.toLowerCase() === conditionId.toLowerCase()) &&
    (!conditions || conditions.includes(row.market.toLowerCase())) && (!assetId || row.asset_id === assetId) &&
    (!orderId || row.id === orderId));
  const row = visible.find(item => item.id === id);
  const labels = useOrderLabels(visible);
  const back = id && !orderId ? () => select(undefined) : close;
  const pending = !!rows?.incomplete;
  // Incomplete coverage blocks sizing globally. A different pending order
  // cannot prevent cancellation of this verified ID. Dispatch rechecks it.
  const stale = read !== 'ready' || (rows?.current && !rows.current());
  const update = () => { refresh(); changed?.(); };
  if (!active || !matchesOwner(client, owner)) return null;
  return <ActionTray visible title={!id ? 'Orders' : row && executable(row) ? 'Cancel order?' : 'Order details'}
    onDismiss={back} restoreFocusRef={restoreFocusRef}>
    <View style={s.body}>
      {read === 'loading' && <Text style={s.note}>Checking open orders…</Text>}
      {read === 'failed' && <Text style={s.note}>Couldn’t refresh orders. Previous amounts may be stale.</Text>}
      {pending && <Text style={s.note}>Order coverage incomplete. Some amounts are pending verification.</Text>}
      {(read === 'failed' || pending || (id && !row && read === 'ready')) &&
        <CheckAction label="Retry order status" onPress={refresh} />}
      {!!id && !row && read === 'ready' && <Text style={s.note}>Order not verified. Check the original receipt.</Text>}
      {row && <Review key={id} {...{ row, owner, client, update }} label={labels?.get(row.id)}
        eligible={!stale && executable(row)} revision={revision} />}
      {!id && !visible.length && !stale && !pending && <Text style={s.text}>No orders for this market.</Text>}
      {!id && visible.map(item => <Pressable key={item.id} accessibilityRole="button" style={s.link}
        onPress={() => select(item.id)}>
        <Text style={s.text}>{labels?.get(item.id)?.title ?? item.market}</Text>
        <Text style={s.gold}>{terms(item)}</Text>
        <Text style={s.note}>{item.unverified ? 'Verifying' : disposition(item)}   {item.size_matched} of {item.original_size} filled</Text>
      </Pressable>)}
      {!!id && <CheckAction label={orderId ? (row && executable(row) ? 'Keep order' : 'Close') : 'Back to orders'} onPress={back} />}
    </View>
  </ActionTray>;
}

function Review({ row, owner, client, label, eligible, revision, update }: Account & {
  row: OpenOrder; label?: Label; eligible: boolean; revision: number; update(): void;
}) {
  const { rows } = useOperations(owner);
  const router = useRouter();
  const intent = cancelIntent(owner, row.id);
  const attempt = rows && latestAttempt(rows, intent);
  const pending = attempt?.state === 'pending' || attempt?.state === 'prepared';
  const completed = attempt?.state === 'completed';
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!attempt) return;
    const next = attempt.id + attempt.state;
    if (last.current !== next && !terminal(row) &&
        (attempt.state === 'completed' || attempt.state === 'failed')) update();
    last.current = next;
  }, [attempt, row, update]);
  const selected = rows?.find(a => a.orderId === row.id && (a.kind === 'buy' || a.kind === 'sell'));
  const target = label?.target ?? selected?.target;
  const receipt = useFills(client, owner, row, selected, target, revision);
  const context = {
    reviewed: row, current: () => matchesOwner(client, owner),
    exact: (id: string) => fetchOpenOrder(client, id),
  };
  const closed = terminal(row);
  const left = remaining(row);
  const expires = row.expiration;
  return <View style={s.body}>
    <Text accessibilityRole="header" style={s.title}>{label?.title ?? row.market}</Text>
    <Text style={s.text}>{terms(row)}</Text>
    <Text style={s.text}>{row.size_matched} of {row.original_size} shares matched</Text>
    <Text style={s.text}>{closed ? disposition(row) + (left ? '   ' + left + ' unfilled' : '') :
      left + ' shares remaining'}</Text>
    {!closed && row.side === 'SELL' && <Text style={s.note}>Remaining shares stay locked until verified.</Text>}
    {!closed && row.side === 'BUY' && <Text style={s.note}>Reserved cash is released only after verification.</Text>}
    {row.order_type === 'GTD' && <Text style={s.note}>{expires
      ? 'Expires ' + new Date(expires * 1000).toUTCString() + '\nTrading ends ' +
        new Date((expires - 60) * 1000).toUTCString() : 'Expiry unavailable'}</Text>}
    <Text selectable style={s.note}>Order {row.id}</Text>
    {Number(row.size_matched) > 0 && <>
      {receipt?.fills.map(fill => <Text key={fill.id} style={s.text}>
        {fill.shares} shares at {cents(fill.price)}{fill.at ? '   ' + new Date(fill.at).toLocaleString() : ''}
      </Text>)}
      {!receipt?.fills.length && <Text style={s.note}>Fill details pending verification</Text>}
      <Text style={s.note}>{receipt?.fees != null ? receipt.fees + ' pUSD in fees' : 'Fee amount unavailable'}</Text>
    </>}
    {!!target && <CheckAction label="View market" onPress={() => router.push(getPolymarketInspectionHref(target))} />}
    {!closed && (!eligible || !operationsEnabled()) && <Text style={s.note}>
      {operationsEnabled() ? 'Checking the remaining quantity.' : 'Cancellation unavailable in preview.'}
    </Text>}
    {!closed && eligible && !pending && !completed && <Text style={s.text}>
      Cancel up to {left} shares. Any fills before cancellation will stand.
    </Text>}
    {(pending || (!closed && !completed)) && <OperationConfirm intent={intent}
      reviewKey={JSON.stringify([row.id, row.asset_id, row.side, row.price, row.size_matched, revision])}
      eligible={eligible && !completed} label="Hold to cancel order" secondaryText={left + ' shares remaining'}
      dispatch={eligible && !completed ? attempt => dispatchCancel(attempt, {
        ...context, cancel: id => cancelOrder(client, id, () => attempt.current() && context.current()),
      }) : undefined}
      verify={attempt => checkCancel(attempt, context)} />}
  </View>;
}

function useFills(client: SecureClient, owner: OperationOwner, row: OpenOrder, submitted: OperationAttempt | undefined,
  target: PolymarketInspectionTarget | undefined, revision: number) {
  const [receipt, set] = useState<{ read: object; value: OrderReceipt }>();
  const { signer, wallet } = owner;
  const read = useMemo(() => ({ client, signer, wallet, row, submitted, target, revision }),
    [client, signer, wallet, row, submitted, target, revision]);
  useEffect(() => {
    if (!target || !Number(row.size_matched)) return;
    // For orders placed elsewhere the venue row and catalog supply the
    // reference. No synthetic operation is ever written to the guard.
    const ref: OperationAttempt = submitted ?? {
      id: row.id, orderId: row.id, createdAt: row.created_at, state: 'accepted', target,
      kind: row.side === 'BUY' ? 'buy' : 'sell', subject: row.market.toLowerCase() + ':' + row.asset_id,
    };
    const controller = new AbortController();
    const account = { signer, wallet };
    void fetchOrderEvidence(client, account, ref, controller.signal).then(data => {
      if (!controller.signal.aborted && matchesOwner(client, account)) set({ read, value: orderReceipt(ref, account, data) });
    }).catch(() => {});
    return () => controller.abort();
  }, [read, client, signer, wallet, row, submitted, target]);
  return receipt?.read === read ? receipt.value : undefined;
}

const s = StyleSheet.create({
  body: { gap: tokens.spacing.sm, paddingBottom: tokens.spacing.sm },
  title: { color: semantic.text.primary, fontSize: tokens.fontSize.lg, fontWeight: '800' },
  text: { color: semantic.text.primary, fontSize: tokens.fontSize.md },
  note: { color: semantic.text.dim, fontSize: tokens.fontSize.sm },
  link: { minHeight: 48, justifyContent: 'center', paddingVertical: tokens.spacing.sm, gap: tokens.spacing.xs },
  gold: { color: tokens.colors.accent, fontWeight: '700' },
});
