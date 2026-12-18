import AsyncStorage from '@react-native-async-storage/async-storage';
import { Connection, PublicKey } from '@solana/web3.js';
import {
  METEORA_DLMM_PROGRAM_IDS, summarizePositionLedger, type LedgerFeeEvidence, type LedgerReason,
} from '@myboon/shared/meteora';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { meteoraClient } from '@/features/meteora/meteora.client';
import { METEORA_RPC_URL } from '@/features/meteora/meteora.config';
import { meteoraPositionSync } from '@/features/meteora/meteora.position-sync';
import { semantic, tokens } from '@/theme';
import { createPositionHistory, performanceInput, performanceStatus, verifiedCoverage, type PositionReference } from './meteora-performance';
import { shortPosition } from './meteora-positions-view';

const history = createPositionHistory(AsyncStorage);
export const rememberPosition = (item: PositionReference) => history.record(item).catch(() => {});
// Keep receipts independent of which wallet tab or detail modal is currently mounted.
meteoraPositionSync.subscribe(item => { void rememberPosition(item); });

const reasons: Record<LedgerReason, string> = {
  incomplete_history: 'The provider has not verified the full history.',
  missing_event_value: 'An event has no USD value.',
  missing_amount: 'Token amounts or mint identities are missing.',
  missing_price: 'A price at the required time is unavailable.',
  missing_fee: 'A confirmed transaction fee is unavailable.',
  unallocated_fee: 'A network fee cannot be assigned to this position alone.',
  missing_removal_fraction: 'A withdrawal has no verified share of principal.',
  missing_valuation: 'A current valuation is unavailable.',
  missing_event_order: 'The order of events is uncertain.',
};
const labels = { open: 'Opened', add: 'Added liquidity', remove: 'Removed liquidity', close: 'Closed',
  claim: 'Claimed fees', reward: 'Claimed rewards', unknown: 'Other activity' };

async function confirmedFees(ref: PositionReference, signatures: string[], cancelled: () => boolean) {
  const rpc = new Connection(METEORA_RPC_URL, 'confirmed');
  const fees: LedgerFeeEvidence[] = [];
  let creation: string | null = null;
  const recent = signatures.length ? await rpc.getSignaturesForAddress(new PublicKey(ref.address),
    { limit: 1000 }, 'confirmed').catch(() => null) : null;
  const confirmed = recent && recent.length < 1000 ? recent.filter(item => !item.err).map(item => item.signature) : null;
  for (let i = 0; i < signatures.length && !cancelled(); i += 10) {
    const batch = signatures.slice(i, i + 10);
    const transactions = await rpc.getParsedTransactions(batch, {
      commitment: 'confirmed', maxSupportedTransactionVersion: 0,
    }).catch(() => []);
    transactions.forEach((tx, index) => {
      if (!tx?.meta || tx.meta.err || tx.transaction.signatures[0] !== batch[index]) return;
      const message = tx.transaction.message;
      const instructions = [...message.instructions, ...tx.meta.innerInstructions?.flatMap(ix => ix.instructions) ?? []];
      if (instructions.some(ix => 'parsed' in ix && ix.program === 'system' && ix.parsed?.type === 'createAccount' &&
        ix.parsed.info?.newAccount === ref.address && ix.parsed.info?.owner === METEORA_DLMM_PROGRAM_IDS['mainnet-beta'])) {
        creation = batch[index];
      }
      const payer = message.accountKeys[0]?.pubkey.toBase58();
      if (!payer) return;
      const actions = message.instructions.filter(ix =>
        ix.programId.toBase58() !== 'ComputeBudget111111111111111111111111111111');
      // Multi-program transactions can pay for unrelated actions. Do not apportion their fee.
      const allocated = actions.length > 0 && actions.every(ix =>
        ix.programId.toBase58() === METEORA_DLMM_PROGRAM_IDS['mainnet-beta'] && 'accounts' in ix &&
        ix.accounts.some(key => key.toBase58() === ref.address) && ix.accounts.some(key => key.toBase58() === ref.pool));
      fees.push({ signature: batch[index], payer, allocated, feeLamports: String(tx.meta.fee),
        blockTime: tx.blockTime ?? null });
    });
  }
  return { fees, creation, confirmed };
}

const money = (value: string | null) => value == null ? '—' : Number(value).toLocaleString('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6,
});
const date = (seconds: number | null) => seconds === null ? 'Date unavailable' : new Date(seconds * 1000).toLocaleString();

type Snapshot = {
  summary: ReturnType<typeof summarizePositionLedger>;
  pair: string;
  stale: boolean;
  at: number;
};

function Receipt({ signature }: { signature: string }) {
  return <Pressable accessibilityRole="link" accessibilityLabel="View transaction in Solana Explorer"
    onPress={() => void Linking.openURL('https://explorer.solana.com/tx/' + encodeURIComponent(signature))}>
    <Text style={styles.link}>{shortPosition(signature)} ↗</Text>
  </Pressable>;
}

export function MeteoraPerformance({ record, position, stale = false, onBack }: {
  record: PositionReference; position?: WalletMeteoraPosition; stale?: boolean; onBack: () => void;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [nonce, setNonce] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const { wallet, pool, address, state, signature } = record;
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    void (async () => {
      const [result, detail] = await Promise.all([
        meteoraClient.getPositionLedger(address),
        meteoraClient.getPool(pool).catch(() => null),
      ]);
      if (cancelled) return;
      const target = { wallet, pool, address, state, signature };
      const events = result.data.events.filter(e => e.walletAddress === wallet &&
        e.positionAddress === address && e.poolAddress === pool);
      const signatures = [...new Set(events.map(e => e.signature).filter(Boolean))];
      const { fees, creation, confirmed } = await confirmedFees(target, signatures, () => cancelled);
      if (cancelled) return;
      const at = Math.floor((Date.now() - result.freshness.ageMs) / 1000);
      const mints: [string, string] | undefined = detail && detail.data.address === pool ?
        [detail.data.tokenX.address, detail.data.tokenY.address] : undefined;
      const coverage = verifiedCoverage(result.data, confirmed, creation);
      const summary = summarizePositionLedger(performanceInput(target, { ...result.data, coverage }, fees, position, mints,
        Math.floor(Date.now() / 1000)));
      const close = summary.events.find(e => e.eventType === 'close' && e.signature);
      if (close) void rememberPosition({ ...target, state: 'closed', signature: close.signature });
      setSnapshot({ summary, pair: detail?.data.pair ?? position?.poolName ?? shortPosition(pool),
        stale: result.freshness.state === 'stale', at });
    })().catch(() => { if (!cancelled) setFailed(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [wallet, pool, address, state, signature, nonce, position]);
  const summary = snapshot?.summary;
  const status = performanceStatus(record, summary?.events ?? [], !!position);
  const isStale = failed || stale || snapshot?.stale;
  const rows = summary ? [
    ['LP result', money(summary.lpResultUsd)],
    ['Holding the same tokens', money(summary.holdingResultUsd)],
    ['Net versus holding', money(summary.versusHoldingUsd)],
    ['Total deposits', money(summary.depositsUsd)],
    ['Returned tokens incl. claims', money(summary.returnedUsd)],
    ['Remaining liquidity + fees', money(summary.remainingUsd)],
    ['Network cost', summary.networkSol === null ? '—' : summary.networkSol + ' SOL'],
    ['Network cost at payment', money(summary.networkUsd)],
  ] : [];
  return <Modal visible animationType="slide" onRequestClose={onBack}>
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.row}>
          <Pressable accessibilityRole="button" onPress={onBack}><Text style={styles.link}>‹ Back</Text></Pressable>
          <Text style={styles.title}>Performance</Text>
          <Pressable accessibilityRole="button" disabled={loading} onPress={() => {
            meteoraClient.clearCache(); setNonce(n => n + 1);
          }}><Text style={styles.link}>{isStale ? 'Retry' : 'Refresh'}</Text></Pressable>
        </View>
        <View style={styles.row}>
          <Text style={styles.title}>{snapshot?.pair ?? position?.poolName ?? shortPosition(pool)}</Text>
          <Text style={styles.note}>{status}</Text>
        </View>
        <Text style={styles.note} selectable>Position {address}</Text>
        {loading && <ActivityIndicator color={tokens.colors.accent} />}
        {isStale && <Text style={styles.note}>{snapshot ? 'Stale · History as of ' + date(snapshot.at) : 'Could not load history. Retry.'}</Text>}
        {summary && <>
          <View style={styles.card}>
            <Text style={styles.note}>{status === 'Closed' ? 'Realized result' : 'Net result'}</Text>
            <Text style={styles.big}>{money(summary.lpResultUsd)}</Text>
            <Text style={styles.note}>After network fees · Refundable rent excluded</Text>
          </View>
          <Text style={styles.title}>Liquidity vs holding</Text>
          {rows.map(([name, value]) => <View key={name} style={styles.row}>
            <Text style={styles.note}>{name}</Text><Text style={styles.value}>{value}</Text>
          </View>)}
          {summary.reasons.length > 0 && <Text style={styles.note}>{summary.reasons.map(r => reasons[r]).join(' ')}</Text>}
          <Text style={styles.title}>Position history</Text>
          {!summary.events.length && <Text style={styles.note}>No recorded history yet.</Text>}
          {summary.events.map((e, i) => <View key={i} style={styles.card}>
            <View style={styles.row}><Text style={styles.value}>{labels[e.eventType]}</Text>
              {e.signature && <Receipt signature={e.signature} />}</View>
            <Text style={styles.note}>{date(e.blockTime)}</Text>
            {e.eventType !== 'open' && e.eventType !== 'close' && <>
              {e.amountX !== null && <Text style={styles.note}>{e.amountX} {e.mintX ? shortPosition(e.mintX) : 'token X'}</Text>}
              {e.amountY !== null && <Text style={styles.note}>{e.amountY} {e.mintY ? shortPosition(e.mintY) : 'token Y'}</Text>}
              {e.totalUsd !== null && <Text style={styles.value}>{money(e.totalUsd)}</Text>}
            </>}
          </View>)}
        </>}
        {signature && !summary?.events.some(e => e.signature === signature) &&
          <View style={styles.row}><Text style={styles.note}>Confirmed close · Awaiting history</Text><Receipt signature={signature} /></View>}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

export function RecentPositions({ wallet }: { wallet: string }) {
  const [items, setItems] = useState<PositionReference[]>();
  const [selected, setSelected] = useState<PositionReference>();
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const read = () => void history.list(wallet).then(rows => {
      if (!cancelled) { setItems(rows); setFailed(false); }
    }, () => { if (!cancelled) setFailed(true); });
    const unsubscribe = history.subscribe(owner => { if (wallet === owner) read(); });
    read();
    return () => { cancelled = true; unsubscribe(); };
  }, [wallet, nonce]);
  const records = items?.filter(row => row.wallet === wallet);
  const closed = records?.filter(row => row.state === 'closed');
  return <View style={styles.card}>
    <Text style={styles.title}>Recent closed positions</Text>
    <Text style={styles.note}>History covers positions known on this device.</Text>
    {failed ? <Pressable accessibilityRole="button" onPress={() => setNonce(n => n + 1)}>
      <Text style={styles.link}>History unavailable. Retry</Text></Pressable>
      : !records ? <ActivityIndicator /> : !closed?.length && <Text style={styles.note}>No confirmed closures yet.</Text>}
    {[...(closed ?? []), ...(records?.filter(row => row.state === 'opened') ?? [])].map((row, index) =>
      <View key={row.pool + row.address}>
      {row.state === 'opened' && index === closed?.length && <Text style={styles.title}>Other recorded positions</Text>}
      <Pressable key={row.pool + row.address} accessibilityRole="button" onPress={() => setSelected(row)}>
      <Text style={styles.link}>{row.state === 'closed' ? 'Closed' : 'Recorded'} · {shortPosition(row.address)} · Pool {shortPosition(row.pool)} ›</Text>
    </Pressable></View>)}
    {selected?.wallet === wallet && <MeteoraPerformance record={selected} onBack={() => setSelected(undefined)} />}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: tokens.colors.ground },
  body: { padding: 20, gap: 16 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 },
  title: { fontSize: 18, fontWeight: '700', color: semantic.text.primary },
  big: { fontSize: 32, fontWeight: '700', color: semantic.text.primary },
  note: { fontSize: 13, lineHeight: 19, color: semantic.text.dim },
  value: { fontSize: 15, color: semantic.text.primary, fontWeight: '600' },
  link: { color: tokens.colors.accent, paddingVertical: 9, fontWeight: '600' },
  card: { gap: 8, padding: 16, borderRadius: 14, backgroundColor: tokens.colors.lift },
});
