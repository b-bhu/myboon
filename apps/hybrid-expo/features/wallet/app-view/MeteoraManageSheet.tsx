import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import { SwipeToConfirm } from '@/features/markets/action/SwipeToConfirm';
import { meteoraPositionActionsAdapter as actions } from '@/features/meteora/meteora.position-actions';
import { meteoraPhaseTwoAdapter as form } from '@/features/meteora/meteora.form-execution';
import { meteoraPositionSync } from '@/features/meteora/meteora.position-sync';
import { notifyWalletDataChanged } from '@/features/wallet/wallet.refresh';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MeteoraBack } from '@/features/meteora/components/MeteoraBack';
import { fetchTokenPrices } from '@/features/swap/swap.api';
import { useWallet } from '@/hooks/useWallet';
import { semantic, tokens } from '@/theme';
import { positionFacts, rangeLabel, shortPosition } from './meteora-positions-view';
import { usd } from './meteora-top';
import { useMeteoraPool } from './useMeteoraPool';
import {
  buildMeteoraPrepareContext, formatManageAmounts, manageOutcome, manageSelectionKey, manageStrip,
  manageSwipeLabel, manageAmountsUsd, manageNetUsd, netWalletAmounts, reviewManage, wrappedSol,
  type ManageOption, type ManageReview, type ManageStrip,
} from './meteora-manage';

const explanation = {
  claim: 'Collect fees and eligible rewards. Your liquidity stays in place.',
  remove: 'The remaining liquidity stays in your range. Fees stay unclaimed.',
  close: 'Withdraw all liquidity, collect fees and rewards, and close the position. Returned rent is separate from earnings.',
};

function Line({ title, value }: { title: string; value: string }) {
  return <View style={styles.row}>
    <Text style={styles.caption}>{title}</Text>
    <Text style={styles.value}>{value}</Text>
  </View>;
}

export function MeteoraManageSheet({ walletAddress, position, stale, onClose, onChanged, onAdd }: {
  walletAddress: string;
  position: WalletMeteoraPosition;
  stale: boolean;
  onClose: () => void;
  onChanged: () => void;
  onAdd: () => void;
}) {
  const wallet = useWallet();
  const walletRef = useRef(wallet);
  useLayoutEffect(() => { walletRef.current = wallet; }, [wallet]);
  const { pool, freshness, error, retry, loading } = useMeteoraPool(position.poolAddress);
  const [option, setOption] = useState<ManageOption>('claim');
  const [preset, setPreset] = useState(50);
  const [nonce, setNonce] = useState(0);
  const [quote, setQuote] = useState<{ key: string; review?: ManageReview; error?: string }>();
  const [strip, setStrip] = useState<ManageStrip & { signature?: string; explorer?: string }>();
  const [progress, setProgress] = useState<string>();
  const submitting = useRef(false);
  const key = manageSelectionKey(walletAddress, position, option, preset) + ':' + nonce;
  const blocked = stale || loading || !!error || freshness?.state === 'stale' || !pool || !freshness
    || !wallet.connected || wallet.address !== walletAddress || !pool.approvedByMeteora;
  const selected = quote?.key === key && !blocked ? quote : undefined;
  const review = selected?.review;
  const estimate = review?.estimate;
  const [valuation, setValuation] = useState<{ estimate: ManageReview['estimate']; prices: { mint: string; usdPrice: number | null }[] }>();
  useEffect(() => {
    if (!estimate) return;
    let cancelled = false;
    void fetchTokenPrices(Object.keys({ ...netWalletAmounts(estimate), ...estimate.remaining })).then(({ prices }) => {
      if (!cancelled) setValuation({ estimate, prices });
    }).catch(() => {
      if (!cancelled) setValuation({ estimate, prices: [] });
    });
    return () => { cancelled = true; };
  }, [estimate]);
  const prices = valuation && valuation.estimate === estimate ? valuation.prices : undefined;
  const net = estimate && prices ? manageNetUsd(estimate, prices) : undefined;
  const netText = net == null ? 'USD unavailable' : (net < 0 ? '−' : '+') + usd(net);
  const running = progress !== undefined;

  useEffect(() => {
    if (strip || running || blocked || !pool || !freshness) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setQuote(undefined);
    const context = buildMeteoraPrepareContext(pool, freshness, walletRef.current, () => walletRef.current);
    void reviewManage(actions, context, position, option, preset, async address => {
      if (!form.getNativeBalance) throw new Error('SOL balance unavailable.');
      return form.getNativeBalance(address);
    }).then(next => {
      if (cancelled) return;
      const expires = Date.parse(next.estimate.asOf) + 30_000 - Date.now();
      const expire = () => setQuote({ key, error: 'Estimate expired. Refresh to review the current amounts.' });
      if (expires <= 0) { expire(); return; }
      setQuote({ key, review: next });
      timer = setTimeout(expire, expires);
    }).catch(reason => {
      if (cancelled) return;
      const message = reason instanceof Error ? reason.message : 'Estimate unavailable.';
      setQuote({ key, error: /no fee|no reward/i.test(message) ? 'Nothing to claim yet.' : message });
    });
    return () => { cancelled = true; clearTimeout(timer); };
  }, [key, position, option, preset, blocked, pool, freshness, strip, running]);

  async function confirm() {
    if (submitting.current || strip || blocked || !review || !pool || !freshness) return;
    if (Date.now() >= Date.parse(review.estimate.asOf) + 30_000) { setNonce(n => n + 1); return; }
    submitting.current = true;
    setProgress('Checking position…');
    try {
      const context = buildMeteoraPrepareContext(pool, freshness, walletRef.current, () => walletRef.current);
      const update = (step: { message: string }) => setProgress(step.message);
      const result = 'removeBps' in review.preview
        ? await actions.executeRemove(context, review.preview, update)
        : await actions.executeClaim(context, review.preview, update);
      setStrip({ ...manageStrip(result.state, { option, preset, message: result.message }),
        signature: result.signature, explorer: result.explorerUrl });
      const confirmed = result.state === 'confirmed' || result.state === 'syncing';
      if (result.state === 'confirmed' && option === 'close') {
        meteoraPositionSync.confirmed({
          wallet: walletAddress, pool: position.poolAddress, address: position.address,
          state: 'closed', signature: result.signature,
        });
      }
      if (manageOutcome(result).reload) onChanged();
      if (confirmed) notifyWalletDataChanged();
    } catch (reason) {
      setStrip(manageStrip('thrown', { option, preset, message: reason instanceof Error ? reason.message : 'Action unavailable.' }));
    } finally {
      setProgress(undefined);
      submitting.current = false;
    }
  }

  const symbols = pool ? { [pool.tokenX.address]: pool.tokenX.symbol, [pool.tokenY.address]: pool.tokenY.symbol } : {};
  const format = (amounts: Record<string, string>, signed = true) => {
    if (!estimate) return '—';
    const text = formatManageAmounts(amounts, estimate, symbols, signed);
    const value = prices && manageAmountsUsd(estimate, prices, amounts);
    return value == null ? text : text + '\n' + (value < 0 ? '−' : '') + usd(value);
  };
  const cost = (lamports: string) => format({ [wrappedSol]: String(-BigInt(lamports)) });
  function retryQuote() {
    setStrip(undefined);
    setNonce(n => n + 1);
    if (blocked) { retry(); onChanged(); }
  }
  return <Modal visible animationType="slide" onRequestClose={() => { if (!running) onClose(); }}>
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <MeteoraBack disabled={running} onPress={onClose} />
        <Text style={styles.heading}>Manage position</Text>
      </View>
      <ScrollView contentContainerStyle={styles.body}>
        <Line title={position.poolName} value={position.balances?.totalUsd == null ? '—' : usd(position.balances.totalUsd)} />
        <Text style={styles.caption}>Pool {shortPosition(position.poolAddress)} · Position {shortPosition(position.address)}
          {' · '}{rangeLabel(position.minPrice, position.maxPrice)}{pool ? ' · Bin ' + pool.binStep : ''}</Text>
        {strip ? <View style={styles.slab} accessibilityLiveRegion="polite">
          <Text style={styles.heading}>{strip.title}</Text>
          <Text style={styles.caption}>{strip.message}</Text>
          {strip.signature && <Text selectable style={styles.caption}>{strip.signature}</Text>}
          {strip.explorer && <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(strip.explorer!)}>
            <Text style={styles.link}>View transaction ↗</Text>
          </Pressable>}
          {strip.buttons === 'retry' && <Pressable accessibilityRole="button" onPress={retryQuote}><Text style={styles.link}>Retry</Text></Pressable>}
          <Pressable accessibilityRole="button" onPress={onClose}><Text style={styles.link}>{strip.locked ? 'Close and check position' : 'Done'}</Text></Pressable>
        </View> : <>
          <View style={styles.row}>
            <Pressable accessibilityRole="button" disabled={running || blocked} onPress={onAdd} style={styles.tab}>
              <Text style={styles.heading}>Add</Text>
            </Pressable>
            {(['claim', 'remove', 'close'] as const).map(id =>
              <Pressable key={id} accessibilityRole="button" disabled={running} accessibilityState={{ selected: option === id }}
                style={[styles.tab, option === id && styles.chosen]} onPress={() => setOption(id)}>
                <Text style={styles.heading}>{id[0].toUpperCase() + id.slice(1)}</Text>
              </Pressable>)}
          </View>
          {option === 'remove' && <View style={styles.row}>
            {[25, 50, 75].map(n => <Pressable key={n} accessibilityRole="button" disabled={running}
              accessibilityState={{ selected: preset === n }} style={[styles.tab, preset === n && styles.chosen]}
              onPress={() => setPreset(n)}><Text style={styles.heading}>{n}%</Text></Pressable>)}
          </View>}
          <Text style={styles.caption}>{explanation[option]}</Text>
          {running ? <Text accessibilityLiveRegion="polite" style={styles.heading}>{progress}</Text>
            : (blocked && !loading) || selected?.error ? <View>
              <Text accessibilityLiveRegion="polite" style={styles.caption}>{selected?.error ?? 'Wallet or pool data unavailable. Refresh to continue.'}</Text>
              <Pressable accessibilityRole="button" onPress={retryQuote}><Text style={styles.link}>Retry</Text></Pressable>
            </View> : !estimate ? <View style={styles.row}><ActivityIndicator color={tokens.colors.accent} /><Text style={styles.caption}>Estimating…</Text></View>
              : <>
                <View style={styles.slab} accessibilityLiveRegion="polite">
                  {option !== 'claim' && <Line title="Withdrawal" value={format(estimate.principal)} />}
                  {option !== 'remove' && <Line title="Fees claimed" value={format(estimate.fees)} />}
                  {!!Object.keys(estimate.rewards).length && <Line title="Rewards" value={format(estimate.rewards)} />}
                  {option === 'close' && <Line title="Token change" value={format(estimate.tokenDeltas)} />}
                  <Line title={`Network · ${estimate.transactionCount} tx`} value={cost(estimate.networkLamports)} />
                  {estimate.rentRequiredLamports !== '0' && <Line title="Account rent" value={cost(estimate.rentRequiredLamports)} />}
                  {estimate.temporaryRentLamports !== '0' && <Line title="Temporary rent¹" value={cost(estimate.temporaryRentLamports)} />}
                  {(option === 'close' || estimate.rentReturnedLamports !== '0') && <Line title="Rent returned"  value={format({ [wrappedSol]: estimate.rentReturnedLamports })} />}
                  <Line title="Net wallet change" value={format(netWalletAmounts(estimate))} />
                  <Line title="Liquidity left" value={format(estimate.remaining, false)} />
                  <Line title="After approval" value={option === 'close' ? 'Closed' : positionFacts(position).status} />
                  {estimate.temporaryRentLamports !== '0' && <Text style={styles.caption}>¹ Temporary rent returns when wrapped SOL is unwrapped.</Text>}
                </View>
              </>}
        </>}
      </ScrollView>
      {!strip && !running && estimate && <View style={styles.footer}>
        <Line title="Estimated net wallet change" value={net === undefined ? 'Pricing…' : netText} />
        {option === 'claim' && net != null && net < 0 && <Text style={styles.warning} accessibilityLiveRegion="polite">
          Claiming costs {usd(-net)} more than you receive. You can wait for more fees.
        </Text>}
        <SwipeToConfirm consentKey={key + estimate.asOf} label={manageSwipeLabel(option, preset)} accent="accent"
          disabled={blocked || running || net === undefined} onComplete={() => void confirm()} />
      </View>}
    </SafeAreaView>
  </Modal>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: tokens.colors.ground, paddingHorizontal: 16 },
  header: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4, gap: 12 },
  body: { paddingVertical: 14, gap: 12 },
  footer: { gap: 10, paddingVertical: 12, borderTopWidth: 1, borderColor: tokens.colors.borderMuted },
  warning: { color: semantic.sentiment.negative, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: tokens.colors.borderMuted },
  chosen: { borderColor: tokens.colors.accent, backgroundColor: tokens.colors.lift },
  slab: { gap: 12, borderRadius: 16, padding: 14, backgroundColor: tokens.colors.lift },
  heading: { fontWeight: '600', fontSize: 15, color: semantic.text.primary },
  value: { textAlign: 'right', flexShrink: 1, fontWeight: '600', fontVariant: ['tabular-nums'], color: semantic.text.primary },
  caption: { fontSize: 13, lineHeight: 19, color: semantic.text.dim, flexShrink: 1 },
  link: { fontSize: 14, fontWeight: '600', color: tokens.colors.accent, paddingVertical: 10 },
});
