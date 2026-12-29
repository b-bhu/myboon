import type { SecureClient } from '@polymarket/client';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import StretchSlider from '@/components/ui/StretchSlider';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { usePolymarketWallet, type PolymarketWallet } from '@/hooks/usePolymarketWallet';
import { semantic, tokens } from '@/theme';
import { sameTarget } from '../accessReturn';
import { OperationConfirm, operationsEnabled } from '../OperationConfirm';
import { operationKey, orderIntent, type OperationAttempt, type OperationOwner } from '../operationGuard';
import { matchesOwner, recoverOrder } from '../operationRecovery';
import { OrderReceiptSheet } from '../OrderReceiptSheet';
import { OrderManager } from '../OrderManager';
import type { PolymarketInspectionTarget } from '../polymarket.navigation';
import { SetupConfirmation } from '../TradingConfirmation';
import { isPolymarketTradeEvent, usePolymarketUserStream } from '../usePolymarketUserStream';
import { readSale, submitSale } from './readSale';
import { reviewSale, saleExpiry, salePercent, saleSize, type SaleInput, type SaleSnapshot } from './sellReview';

type Target = PolymarketInspectionTarget;
type Account = { client: SecureClient; owner: OperationOwner };
type Props = { wallet: string; target: Target; close: () => void };
const shortcuts = [25, 50, 75, 100].map(value => ({ value, label: value === 100 ? 'Max' : value + '%' }));
const cents = (n: number) => Number((n * 100).toFixed(4)) + '¢';
const amount = (n: number) => String(Number(n.toFixed(6))) + ' pUSD';

function Action({ label, press, selected }: { label: string; press: () => void; selected?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }}
    style={[s.action, selected && s.selected]} onPress={press}>
    <Text style={s.accent}>{label}</Text>
  </Pressable>;
}

function Stat({ label, value }: { label: string; value: string }) {
  return <View accessible style={s.row}>
    <Text style={s.note}>{label}</Text><Text style={s.value}>{value}</Text>
  </View>;
}

export function SellReviewSheet({ wallet, target, close }: Props) {
  const poly = usePolymarketWallet();
  const { client, tradingAddress, polygonAddress } = poly;
  const owner = useMemo(() => polygonAddress ? { signer: polygonAddress, wallet } : null, [polygonAddress, wallet]);
  if (!owner || !client || tradingAddress?.toLowerCase() !== wallet.toLowerCase() || !matchesOwner(client, owner)) return null;
  return <Sale key={JSON.stringify([operationKey(owner), target])} client={client} owner={owner}
    poly={poly} target={target} close={close} />;
}

function Sale({ client, owner, poly, target, close }: Account & {
  poly: PolymarketWallet; target: Target; close(): void;
}) {
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<SaleSnapshot | null>();
  const [status, setStatus] = useState<'loading' | 'failed' | 'ready'>('loading');
  const [input, edit] = useState<SaleInput>({ shares: '', mode: 'market', cents: '' });
  const [dragging, setDragging] = useState(false);
  const [receipt, showReceipt] = useState<OperationAttempt>();
  const [orders, showOrders] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const [enableError, setEnableError] = useState(false);
  const [, tick] = useState(0);
  const initialized = useRef(false);
  const active = useRef(false);
  const request = useRef<AbortController | null>(null);
  const stop = useCallback(() => {
    active.current = false;
    request.current?.abort();
  }, []);
  const dismiss = () => { stop(); close(); };
  useFocusEffect(useCallback(() => {
    active.current = matchesOwner(client, owner);
    return stop;
  }, [stop, client, owner]));
  const load = useCallback(async () => {
    if (!active.current || !matchesOwner(client, owner)) return;
    request.current?.abort();
    const next = new AbortController();
    request.current = next;
    setStatus('loading');
    try {
      const fresh = await readSale(client, owner, target, next.signal);
      if (next.signal.aborted || !matchesOwner(client, owner)) return;
      setData(fresh);
      setStatus('ready');
      if (fresh?.inventory?.free && !initialized.current) {
        initialized.current = true;
        const shares = saleSize(fresh.inventory.free, 100);
        edit(old => ({ ...old, shares }));
      }
    } catch {
      if (!next.signal.aborted) setStatus('failed');
    }
  }, [client, owner, target]);
  useFocusedAppStateInterval(load, 15_000, { enabled: !receipt && !orders, resetKey: load, runImmediately: true });
  usePolymarketUserStream(receipt || orders ? null : client, event => {
    if (isPolymarketTradeEvent(event) || (event && typeof event === 'object' && 'type' in event && event.type === 'order')) {
      void load();
    }
  }, () => { if (status !== 'loading') void load(); });

  const expiry = data && saleExpiry(data);
  useEffect(() => {
    if (!expiry) return;
    const timer = setTimeout(() => tick(value => value + 1), Math.max(0, expiry - Date.now()));
    return () => clearTimeout(timer);
  }, [expiry]);
  const done = (row: OperationAttempt) => {
    if (!active.current || !matchesOwner(client, owner) || row.kind !== 'sell' || !row.target ||
        !sameTarget(row.target, target)) return;
    request.current?.abort();
    showReceipt(row);
  };
  if (receipt) return <OrderReceiptSheet attempt={receipt} client={client} owner={owner} close={dismiss} />;
  if (orders) return <OrderManager client={client} owner={owner} conditionId={target.conditionId}
    assetId={target.assetId} close={dismiss} />;

  const free = data?.inventory?.free ?? 0;
  const result = data && status === 'ready' ? reviewSale(data, input, Date.now()) : null;
  const review = result?.ok ? result.review : null;
  const source = request.current;
  const enabled = operationsEnabled();
  const ready = poly.isReady && poly.canSignLocally && !poly.isLoading && !enabling;
  const enable = async () => {
    if (!enabled || enabling || poly.isLoading || !active.current || !matchesOwner(client, owner)) return;
    setEnabling(true);
    setEnableError(false);
    try {
      await poly.enable();
      await load();
    } catch { setEnableError(true); }
    finally { setEnabling(false); }
  };
  const market = input.mode === 'market';
  const update = (shares: string) => {
    initialized.current = true;
    edit(old => ({ ...old, shares }));
  };
  const pick = (percent: number) => update(saleSize(free, percent));
  return <Modal visible transparent animationType="slide" onRequestClose={dismiss}>
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardAvoidingView style={s.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Dismiss sale" accessibilityRole="button" onPress={dismiss} />
        <View style={[s.sheet, { paddingBottom: insets.bottom + 12 }]} accessibilityViewIsModal>
          <View style={s.row}>
            <Text accessibilityRole="header" style={s.title}>Sell shares</Text>
            <Action label="Close" press={dismiss} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
            {data && <>
              <Text style={s.value}>{data.question}</Text>
              <Stat label={data.label} value={owner.wallet.slice(0, 6) + '…' + owner.wallet.slice(-4)} />
              <Stat label={status === 'ready' ? 'Free shares' : 'Last verified free shares'}
                value={data.inventory ? String(free) : 'Unavailable'} />
              {!!data.inventory?.locked && <Stat label="Locked by open orders" value={String(data.inventory.locked)} />}
              {(!data.inventory || !!data.inventory.locked) && <Action label="View open orders" press={() => {
                if (!active.current || !matchesOwner(client, owner)) return;
                stop();
                showOrders(true);
              }} />}
              <View style={s.modes}>{(['market', 'limit'] as const).map(mode =>
                <Action key={mode} label={mode === 'market' ? 'Market' : 'Limit'} selected={input.mode === mode}
                  press={() => edit(old => ({ ...old, mode }))} />)}</View>
              <View style={s.row}>
                <Text style={s.note}>Shares to sell</Text>
                <TextInput style={s.input} accessibilityLabel="Shares to sell" keyboardType="decimal-pad"
                  value={input.shares} onChangeText={update} />
              </View>
              <StretchSlider min={0} max={100} step={1} value={salePercent(free, input.shares)} shortcuts={shortcuts}
                disabled={status !== 'ready' || !free} onStart={() => setDragging(true)} onChange={pick}
                onEnd={value => { pick(value); setDragging(false); }} onCancel={() => setDragging(false)} />
              <Text style={s.note}>Max uses whole hundredths of free shares.
                {!!data.book?.minOrderSize && ' Minimum ' + data.book.minOrderSize + ' shares.'}</Text>
              {market ? <Text style={s.note}>Fill or kill. All selected shares must sell at the protected price or better.</Text> :
                <>
                  <View style={s.row}>
                    <Text style={s.note}>Minimum price in cents</Text>
                    <TextInput style={s.input} accessibilityLabel="Minimum price in cents" keyboardType="decimal-pad"
                      value={input.cents} onChangeText={cents => edit(old => ({ ...old, cents }))} />
                  </View>
                  <Text style={s.note}>{!!data.book?.tickSize && 'Price step ' + cents(data.book.tickSize) + '. '}
                    Good until canceled. Open shares stay locked until filled, canceled or closed by Polymarket.</Text>
                </>}
            </>}
            {status === 'loading' ? <ActivityIndicator accessibilityLabel="Checking shares and bids" color={tokens.colors.accent} /> :
              status === 'failed' ? <Text accessibilityRole="alert" style={s.note}>
                {data ? 'Could not refresh. Previous figures are out of date.' : 'Could not verify the position and market.'}
              </Text> : data === null ? <Text style={s.value}>No shares held on this side.</Text> :
                result && !result.ok && <Text accessibilityLiveRegion="polite" style={s.note}>{result.message}</Text>}
            {review && <>
              {review.average != null && <Stat label="Average at current bids" value={cents(review.average)} />}
              <Stat label={market ? 'Worst allowed price' : 'Minimum price'} value={cents(review.order.price)} />
              {review.impact != null && <Stat label="Impact from best bid" value={cents(review.impact)} />}
              {!market && <>
                <Stat label="At current bids" value={review.immediately + ' shares'} />
                <Stat label="May rest and lock" value={review.resting + ' shares'} />
              </>}
              <Stat label="Estimated fees" value={amount(review.fee)} />
              <Stat label="Estimated net if filled" value={amount(review.net)} />
              <Stat label="Shares left if filled" value={String(review.remaining)} />
            </>}
            {status !== 'loading' && <Action label={status === 'failed' ? 'Retry' : 'Refresh review'} press={load} />}
            {!enabled ? <Text style={s.note}>Preview only. Selling is disabled.</Text> :
              !ready ? <>
                {enableError && <Text style={s.note}>Could not enable trading. Review your wallet and try again.</Text>}
                {!poly.isLoading && !enabling && <Action label="Enable trading" press={enable} />}
              </> : status === 'ready' && data && (data.venue === 'open' || data.venue === 'close-only') &&
                !!data.inventory?.free && !data.approved ?
                <SetupConfirmation client={client} owner={owner} target={target} scope={data.scope} refresh={load}
                  verifySale={async () => {
                    const fresh = await readSale(client, owner, target, new AbortController().signal);
                    return active.current && !!fresh && fresh.ordersCurrent?.() !== false &&
                      !!fresh.inventory?.free && sameTarget(fresh.target, target) &&
                      fresh.scope === data.scope && fresh.venue === data.venue && !fresh.approved;
                  }} /> : null}
            {enabled && <OperationConfirm intent={orderIntent(owner, 'sell', target)}
              reviewKey={JSON.stringify([review?.signature, review?.expires, input])}
              label="Hold to sell" secondaryText={input.shares + ' shares'}
              eligible={!!review && ready && !dragging && matchesOwner(client, owner)}
              dispatch={review && ready && !dragging ? attempt => submitSale(client, owner, review, input, {
                ...attempt, current: () => active.current && request.current === source && !source?.signal.aborted && attempt.current(),
              }) : undefined}
              verify={row => recoverOrder(client, owner, row, () => active.current && matchesOwner(client, owner))}
              onResolved={done} onRefused={done} onDetachedReceipt={done} />}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </GestureHandlerRootView>
  </Modal>;
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: semantic.background.nav, justifyContent: 'flex-end' },
  sheet: { maxHeight: '92%', backgroundColor: semantic.background.screen, paddingHorizontal: tokens.spacing.lg,
    borderTopRightRadius: 24, borderTopLeftRadius: 24 },
  content: { gap: 10, paddingBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  modes: { flexDirection: 'row', gap: 12 },
  action: { paddingHorizontal: 12, minHeight: 44, justifyContent: 'center' },
  selected: { backgroundColor: semantic.background.lift, borderRadius: 12 },
  accent: { color: tokens.colors.accent, fontSize: 16, fontWeight: '700' },
  input: { fontSize: 20, color: semantic.text.primary, minWidth: 108, minHeight: 48, textAlign: 'right',
    borderRadius: 12, paddingHorizontal: 12, backgroundColor: semantic.background.lift },
  title: { fontSize: 22, fontWeight: '700', color: semantic.text.primary },
  note: { color: semantic.text.dim, fontSize: 14, lineHeight: 20, flexShrink: 1 },
  value: { fontSize: 16, fontWeight: '600', color: semantic.text.primary, fontVariant: ['tabular-nums'] },
});
