import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useWallet } from '@/hooks/useWallet';
import { semantic, tokens } from '@/theme';
import { pacificGet } from '@/features/perps/perps.public-api';
import { cancelOrder, cancelStopOrder, closePosition, type SignMessageFn } from '@/features/perps/perps.signed-api';
import type { RawPosition, RawOrder, RawAccountInfo } from '@/features/perps/perps.types';
import type { MovePrefill } from '../move-prefill';

type Exit = { label: string; run: (sign: SignMessageFn) => Promise<unknown> };

function useRead<T>(path: string, enabled: boolean, version: number) {
  const [result, setResult] = useState<{ version: number; data: T | null }>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void pacificGet<T>(path).then(data => {
      if (active) setResult({ version, data: data ?? null });
    }, () => { if (active) setResult({ version, data: null }); });
    return () => { active = false; };
  }, [path, enabled, version]);
  return result?.version === version ? result.data : undefined;
}

function Action({ label, press, disabled }: { label: string; press: () => void; disabled?: boolean }) {
  // A delayed native press from a dismissed review cannot start a new exit.
  const live = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    live.current = disabled ? null : press;
    return () => { live.current = null; };
  }, [press, disabled]);
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={() => { if (live.current === press) press(); }}
    style={[styles.action, disabled && { opacity: 0.45 }]}>
    <Text style={styles.link}>{label}</Text>
  </Pressable>;
}

// AppView retains only the operation across privacy changes. Wallet access,
// reads and unconfirmed reviews belong to the visible exit body.
export function usePacificaExitRequest(owner: string | null) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ owner: string; message: string }>();
  const [version, refresh] = useState(0);
  async function submit(run: () => Promise<unknown>) {
    if (!owner || pending.current) return;
    pending.current = true;
    setBusy(true);
    setResult(undefined);
    try {
      await run();
      setResult({ owner, message: 'Request submitted. Refresh to verify your remaining exposure.' });
    } catch {
      setResult({ owner, message: 'Could not confirm the result. Check Pacifica before trying again.' });
    } finally {
      pending.current = false;
      setBusy(false);
      refresh(v => v + 1);
    }
  }
  return { busy, version, refresh, submit, message: result?.owner === owner ? result.message : '' };
}

export function PacificaExit({ owner, onOpenMove, request }: {
  owner: string | null; onOpenMove?: (prefill: MovePrefill) => void;
  request: ReturnType<typeof usePacificaExitRequest>;
}) {
  const wallet = useWallet();
  const current = useRef(wallet);
  current.current = wallet;
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [review, renderReview] = useState<Exit>();
  // Dismissing or replacing the review retires it before React commits.
  const activeReview = useRef<Exit | undefined>(undefined);
  function setReview(next: Exit | undefined) {
    activeReview.current = next;
    renderReview(next);
  }
  const { busy, version, refresh, message, submit } = request;
  const available = !!owner && wallet.connected && wallet.address === owner;
  const query = '?account=' + encodeURIComponent(owner ?? '');
  const account = useRead<RawAccountInfo>('/account' + query, available, version);
  const orders = useRead<RawOrder[]>('/orders' + query, available, version);
  const positions = useRead<RawPosition[]>('/positions' + query, available, version);
  if (!available || !owner) return <Text style={styles.text}>Connect your Solana wallet to check Pacifica exits.</Text>;
  const canSign = !!wallet.signMessage && !busy;
  const balance = account?.available_to_withdraw;
  const validBalance = typeof balance === 'string' && /^\d+(?:\.\d+)?$/.test(balance) && Number.isFinite(Number(balance));
  const confirm = (exit: Exit) => {
    if (activeReview.current !== exit) return;
    setReview(undefined);
    void submit(() => exit.run(async bytes => {
      const live = current.current;
      if (!mounted.current || !live.connected || live.address !== owner || !live.signMessage) {
        throw Error('Wallet changed');
      }
      const signature = await live.signMessage(bytes);
      if (!mounted.current || current.current.address !== owner) throw Error('Wallet changed');
      if (!(signature instanceof Uint8Array)) throw Error('Expected one signature');
      return signature;
    }));
  };
  const status = (value: unknown) => <Text style={styles.text}>{value === undefined ? 'Loading…' : 'Unavailable'}</Text>;
  return (
    <ScrollView contentContainerStyle={styles.body}>
      <Text style={styles.text}>Exit only · New orders and deposits are closed.</Text>
      {!wallet.signMessage && <Text style={styles.text}>Reconnect with a wallet that supports message signing.</Text>}
      <Text selectable style={styles.text}>{owner}</Text>
      <Action label="Refresh balances, positions and orders" disabled={busy} press={() => { setReview(undefined); refresh(v => v + 1); }} />
      {!!message && <Text accessibilityLiveRegion="polite" style={styles.text}>{message}</Text>}
      {busy && <Text style={styles.text}>Checking request…</Text>}
      <Text style={styles.title}>Available to withdraw</Text>
      {validBalance ? <>
        <Text style={styles.text}>{balance} USDC · $1 withdrawal fee</Text>
        {Number(balance) > 1 && onOpenMove && <Action label="Withdraw with Move" disabled={!canSign} press={() => onOpenMove({ from: 'pacifica' })} />}
      </> : status(account)}
      <Text style={styles.title}>Positions</Text>
      {!Array.isArray(positions) ? status(positions) : !positions.length ? <Text style={styles.text}>No open positions</Text>
        : positions.map((p, i) => {
          if (!p?.symbol || !['ask', 'bid'].includes(p.side) || !(Number(p.amount) > 0)) return <Text key={i} style={styles.text}>Unavailable</Text>;
          const label = `Close ${p.amount} ${p.symbol} ${p.side === 'bid' ? 'long' : 'short'} · reduce only · 1% slippage`;
          return <Action key={p.symbol} label={label} disabled={!canSign} press={() => setReview({ label,
            run: sign => closePosition(p.symbol, p.side === 'bid' ? 'ask' : 'bid', Number(p.amount), owner, sign),
          })} />;
        })}
      <Text style={styles.title}>Open orders</Text>
      {!Array.isArray(orders) ? status(orders) : !orders.length ? <Text style={styles.text}>No open orders</Text>
        : orders.map((order, i) => {
          if (!order?.symbol || !Number.isSafeInteger(order.order_id)) return <Text key={i} style={styles.text}>Unavailable</Text>;
          const label = `Cancel ${order.symbol} ${order.side} · ${order.order_type} #${order.order_id}`;
          const cancel = Number(order.stop_price) ? cancelStopOrder : cancelOrder;
          return <Action key={order.order_id} label={label} disabled={!canSign} press={() => setReview({ label,
            run: sign => cancel(order.order_id, order.symbol, owner, sign),
          })} />;
        })}
      {review && <View style={styles.review}>
        <Text style={styles.title}>{review.label}?</Text>
        <Action label="Confirm and sign" disabled={!canSign} press={() => void confirm(review)} />
        <Action label="Go back" press={() => setReview(undefined)} />
      </View>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { gap: 10, paddingBottom: 50, paddingTop: 12 },
  title: { fontSize: 17, fontWeight: '700', color: semantic.text.primary, marginTop: 10 },
  text: { color: semantic.text.dim, fontSize: 14, lineHeight: 20 },
  link: { color: tokens.colors.primaryDim, fontSize: 15, fontWeight: '600' },
  action: { minHeight: 44, justifyContent: 'center' },
  review: { padding: 12, backgroundColor: tokens.colors.walletCore, borderRadius: 12 },
});
