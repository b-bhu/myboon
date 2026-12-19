import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, ScrollView, TextInput, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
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
import { rangeLabel, shortPosition } from './meteora-positions-view';
import { PairIcons, PositionTokenIcon } from '@/features/meteora/components/position-icons';
import { meteoraPreparationErrorMessage } from '@myboon/shared/meteora';
import { dollars } from './MeteoraPositionDetail';
import { useMeteoraPool } from './useMeteoraPool';
import {
  buildMeteoraPrepareContext, formatManageAmounts, manageOutcome, manageSelectionKey, manageStrip,
  manageSwipeLabel, manageAmountsUsd, manageNetUsd, netWalletAmounts, reviewManage,
  reviewDeposit, wrappedSol, type AddReview, type ManageTab, type ManageReview, type ManageStrip,
} from './meteora-manage';

export function MeteoraManageSheet({ walletAddress, position, stale, onClose, onChanged, initialOption = 'claim' }: {
  walletAddress: string;
  position: WalletMeteoraPosition;
  stale: boolean;
  onClose: () => void;
  onChanged: () => void;
  initialOption?: ManageTab;
}) {
  const wallet = useWallet();
  const walletRef = useRef(wallet);
  useLayoutEffect(() => { walletRef.current = wallet; }, [wallet]);
  const { pool, freshness, error, retry, loading } = useMeteoraPool(position.poolAddress);
  const [option, setOption] = useState<ManageTab>(initialOption);
  const [amountX, setAmountX] = useState('');
  const [amountY, setAmountY] = useState('');
  const [balances, setBalances] = useState<{ x: string | null; y: string | null }>();
  const adding = option === 'add';
  const empty = adding && !amountX && !amountY;
  const [preset, setPreset] = useState(50);
  const [nonce, setNonce] = useState(0);
  const [quote, setQuote] = useState<{ key: string; review?: ManageReview | AddReview; error?: string }>();
  const [strip, setStrip] = useState<ManageStrip & { signature?: string; explorer?: string }>();
  const [progress, setProgress] = useState<string>();
  const submitting = useRef(false);
  const key = JSON.stringify([manageSelectionKey(walletAddress, position, option, preset),
    position.lowerBinId, position.upperBinId, nonce, adding && amountX, adding && amountY]);
  const blocked = stale || loading || !!error || freshness?.state === 'stale' || !pool || !freshness
    || pool.address !== position.poolAddress || !wallet.connected || wallet.address !== walletAddress || !pool.approvedByMeteora;
  const selected = quote?.key === key && !blocked ? quote : undefined;
  const review = selected?.review;
  const estimate = review?.estimate;
  const [valuation, setValuation] = useState<{ estimate: AddReview['estimate']; prices: { mint: string; usdPrice: number | null }[] }>();
  useEffect(() => {
    if (!estimate) return;
    let cancelled = false;
    void fetchTokenPrices(Object.keys(netWalletAmounts(estimate))).then(({ prices }) => {
      if (!cancelled) setValuation({ estimate, prices });
    }).catch(() => {
      if (!cancelled) setValuation({ estimate, prices: [] });
    });
    return () => { cancelled = true; };
  }, [estimate]);
  const prices = valuation && valuation.estimate === estimate ? valuation.prices : undefined;
  const net = estimate && prices ? manageNetUsd(estimate, prices) : undefined;
  const netText = net == null ? 'USD unavailable' : (net < 0 ? '−' : net > 0 ? '+' : '') + dollars(Math.abs(net));
  const running = progress !== undefined;
  useEffect(() => {
    if (!adding || !pool || blocked || !form.getWalletBalances) return;
    let cancelled = false;
    setBalances(undefined);
    const native = pool.tokenX.address === wrappedSol || pool.tokenY.address === wrappedSol;
    void Promise.all([
      form.getWalletBalances(pool, walletAddress).catch(() => null),
      native && form.getNativeBalance ? form.getNativeBalance(walletAddress).catch(() => null) : null,
    ]).then(([tokens, sol]) => {
      if (!cancelled) setBalances({
        x: pool.tokenX.address === wrappedSol ? sol : tokens?.x ?? null,
        y: pool.tokenY.address === wrappedSol ? sol : tokens?.y ?? null,
      });
    });
    return () => { cancelled = true; };
  }, [pool, walletAddress, adding, blocked, nonce]);

  useEffect(() => {
    if (strip || running || empty || blocked || !pool || !freshness) return;
    if (adding && form.getWalletBalances && !balances) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setQuote(undefined);
    const context = buildMeteoraPrepareContext(pool, freshness, walletRef.current, () => walletRef.current);
    const load = () => option === 'add'
      ? reviewDeposit(actions, context, position, amountX, amountY, balances)
      : reviewManage(actions, context, position, option, preset, async address => {
          if (!form.getNativeBalance) throw new Error('SOL balance unavailable.');
          return form.getNativeBalance(address);
        });
    const start = setTimeout(() => void load().then(next => {
      if (cancelled) return;
      const expires = Date.parse(next.estimate.asOf) + 30_000 - Date.now();
      const expire = () => setQuote({ key, error: 'Estimate expired. Refresh to review the current amounts.' });
      if (!(expires > 0 && expires <= 30_000)) { expire(); return; }
      setQuote({ key, review: next });
      timer = setTimeout(expire, expires);
    }).catch(reason => {
      if (cancelled) return;
      const message = meteoraPreparationErrorMessage(reason);
      setQuote({ key, error: option === 'claim' && /no fee|no reward/i.test(message) ? 'Nothing to claim yet.' : message });
    }), adding ? 450 : 0);
    return () => { cancelled = true; clearTimeout(start); clearTimeout(timer); };
  }, [key, position, option, preset, blocked, pool, freshness, strip, running, amountX, amountY, adding, empty, balances]);

  async function confirm() {
    if (submitting.current || strip || blocked || !review || !pool || !freshness) return;
    const age = Date.now() - Date.parse(review.estimate.asOf);
    if (!prices || !(age >= 0 && age < 30_000)) { setNonce(n => n + 1); return; }
    submitting.current = true;
    setProgress('Checking position…');
    try {
      const context = buildMeteoraPrepareContext(pool, freshness, walletRef.current, () => walletRef.current);
      const update = (step: { message: string }) => setProgress(step.message);
      const result = 'tokenXAtomic' in review.preview
        ? await actions.executeAdd(context, review.preview, update)
        : 'removeBps' in review.preview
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
      setStrip(manageStrip('thrown', { option, preset, message: meteoraPreparationErrorMessage(reason) }));
    } finally {
      setProgress(undefined);
      submitting.current = false;
    }
  }

  const symbols = pool ? { [pool.tokenX.address]: pool.tokenX.symbol, [pool.tokenY.address]: pool.tokenY.symbol } : {};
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
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        <View style={styles.row}>
          {pool && <PairIcons pool={pool} size={32} />}
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.pair}>{pool?.pair ?? position.poolName}</Text>
            <Text style={styles.caption}>{shortPosition(position.address)}
              {pool ? ' · ' + (pool.baseFeePct == null ? '' : pool.baseFeePct + '% · ') + 'Bin ' + pool.binStep : ''}
            </Text>
            <Text style={styles.caption}>{rangeLabel(position.minPrice, position.maxPrice)}</Text>
          </View>
          {position.balances?.totalUsd != null && <Text style={styles.pair}>{dollars(position.balances.totalUsd)}</Text>}
        </View>
        {strip ? <View style={styles.slab} accessibilityLiveRegion="polite">
          <Text style={styles.heading}>{strip.title}</Text>
          <Text style={styles.caption}>{strip.message}</Text>
          {strip.signature && <Text selectable style={styles.caption}>{strip.signature}</Text>}
          {strip.locked && strip.explorer && <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(strip.explorer!)}>
            <Text style={styles.link}>View transaction ↗</Text>
          </Pressable>}
          {strip.buttons === 'retry' && <Pressable accessibilityRole="button" onPress={retryQuote}><Text style={styles.link}>Retry</Text></Pressable>}
          <Pressable accessibilityRole="button" onPress={onClose}><Text style={styles.link}>{strip.locked ? 'Close and check position' : 'Done'}</Text></Pressable>
        </View> : <>
          <View style={styles.tabs}>
            {(['add', 'claim', 'remove', 'close'] as const).map(id =>
              <Pressable key={id} accessibilityRole="tab" disabled={running} accessibilityState={{ selected: option === id }}
                style={[styles.tab, option === id && styles.chosen]} onPress={() => setOption(id)}>
                <Text style={[styles.label, option === id && styles.active]}>{id[0].toUpperCase() + id.slice(1)}</Text>
              </Pressable>)}
          </View>
          {option === 'remove' && <View style={styles.tabs}>
            {[25, 50, 75].map(n => <Pressable key={n} accessibilityRole="button" disabled={running}
              accessibilityState={{ selected: preset === n }} style={[styles.tab, preset === n && styles.chosen]}
              onPress={() => setPreset(n)}><Text style={[styles.label, preset === n && styles.active]}>{n}%</Text></Pressable>)}
          </View>}
          {adding && pool && <>
            {(['x', 'y'] as const).map(side => {
              const token = side === 'x' ? pool.tokenX : pool.tokenY;
              const raw = estimate?.tokenDeltas[token.address];
              const value = prices && estimate && raw != null
                ? manageAmountsUsd(estimate, prices, { [token.address]: raw }) : null;
              return <View key={side} style={styles.inputBox}>
                <View style={styles.row}>
                  <PositionTokenIcon token={token} size={25} />
                  <Text style={styles.value}>{token.symbol}</Text>
                  <TextInput editable={!running && !blocked} accessibilityLabel={'Add ' + token.symbol}
                    placeholder="0" placeholderTextColor={semantic.text.dim} keyboardType="decimal-pad"
                    value={side === 'x' ? amountX : amountY} onChangeText={side === 'x' ? setAmountX : setAmountY}
                    style={styles.input} />
                </View>
                <View style={styles.row}>
                  <Text style={styles.caption}>{balances?.[side] != null ? `Available ${balances[side]} ${token.symbol}` : ''}</Text>
                  {value != null && <Text style={styles.caption}>{dollars(Math.abs(value))}</Text>}
                </View>
              </View>;
            })}
            <Text style={styles.caption}>Add one or both tokens using Spot in this range.</Text>
          </>}
          {running ? <Text accessibilityLiveRegion="polite" style={styles.value}>{progress}</Text>
            : (blocked && !loading) || selected?.error ? <View>
              <Text accessibilityLiveRegion="polite" style={styles.caption}>{selected?.error ?? 'Wallet or pool data unavailable. Refresh to continue.'}</Text>
              <Pressable accessibilityRole="button" onPress={retryQuote}><Text style={styles.link}>Retry</Text></Pressable>
            </View> : empty ? null : !estimate || !pool ? <View style={styles.row}>
              <ActivityIndicator color={tokens.colors.accent} /><Text style={styles.caption}>Estimating…</Text>
            </View> : adding ? null : <>
              <View style={styles.slab} accessibilityLiveRegion="polite">
                <Text style={styles.kicker}>YOU RECEIVE</Text>
                {Object.entries(estimate.tokenDeltas).map(([mint, raw]) => {
                  const token = [pool.tokenX, pool.tokenY].find(item => item.address === mint);
                  if (BigInt(raw) === 0n) return null;
                  const amounts = { [mint]: String(BigInt(raw) < 0n ? -BigInt(raw) : BigInt(raw)) };
                  const value = prices && manageAmountsUsd(estimate, prices, amounts);
                  return <View style={styles.row} key={mint}>
                    {token && <PositionTokenIcon token={token} size={25} />}
                    <Text style={[styles.value, { flex: 1 }]}>{formatManageAmounts(amounts, estimate, symbols, false)}</Text>
                    {value != null && <Text style={styles.caption}>{dollars(value)}</Text>}
                  </View>;
                })}
              </View>
              {option === 'close' && <Text style={styles.caption}>Closes this position and collects fees. Returned rent is included in the net change.</Text>}
              {option === 'remove' && <Text style={styles.caption}>Unclaimed fees stay in your position.</Text>}
            </>}
        </>}
      </ScrollView>
      {!strip && <View style={styles.footer}>
        <View style={styles.row}>
          <Text style={styles.label}>Net wallet change</Text>
          <Text style={styles.pair}>{!estimate ? '—' : net === undefined ? 'Pricing…' : netText}</Text>
        </View>
        {estimate && net != null && option !== 'close' && <Text style={styles.caption}>
          Includes network costs{estimate.rentRequiredLamports !== '0' ? ' and account rent' : estimate.rentReturnedLamports !== '0' ? ' and returned rent' : ''}.
        </Text>}
        {estimate && net === null && <Text style={styles.caption}>{formatManageAmounts(netWalletAmounts(estimate), estimate, symbols)}</Text>}
        {option === 'claim' && net != null && net < 0 && <Text style={styles.warning} accessibilityLiveRegion="polite">
          Claiming costs {dollars(-net)} more than you receive. You can wait for more fees.
        </Text>}
        <SwipeToConfirm consentKey={key + estimate?.asOf} label={running ? 'Confirming…' : empty ? 'Enter an amount' : !estimate && !selected?.error && !blocked ? 'Estimating…' : manageSwipeLabel(option, preset)} accent="accent"
          disabled={blocked || running || !estimate || net === undefined} onComplete={() => void confirm()} />
      </View>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  </Modal>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: tokens.colors.ground, paddingHorizontal: 16 },
  header: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4, gap: 12 },
  body: { paddingVertical: 20, gap: 16 },
  footer: { gap: 12, paddingVertical: 14, borderTopWidth: 1, borderColor: tokens.colors.borderMuted },
  warning: { color: semantic.sentiment.negative, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  tabs: { flexDirection: 'row', padding: 3, backgroundColor: tokens.colors.walletCore, borderRadius: 10,
    borderWidth: 1, borderColor: tokens.colors.borderMuted },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44, borderRadius: 7 },
  chosen: { backgroundColor: tokens.colors.ground, borderWidth: 1, borderColor: tokens.colors.primary },
  active: { color: semantic.text.primary },
  slab: { gap: 18, borderRadius: 12, padding: 16, backgroundColor: semantic.background.surface,
    borderWidth: 1, borderColor: tokens.colors.borderMuted },
  inputBox: { borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: tokens.colors.lift },
  input: { flex: 1, textAlign: 'right', color: semantic.text.primary, fontSize: 23, fontWeight: '600', minHeight: 44 },
  heading: { fontWeight: '700', fontSize: 23, color: semantic.text.primary },
  pair: { fontWeight: '700', fontSize: 19, color: semantic.text.primary, fontVariant: ['tabular-nums'] },
  kicker: { fontWeight: '700', fontSize: 12, letterSpacing: 1, color: semantic.text.dim },
  label: { fontWeight: '600', fontSize: 14, color: semantic.text.dim },
  value: { flexShrink: 1, fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'], color: semantic.text.primary },
  caption: { fontSize: 13, lineHeight: 19, color: semantic.text.dim, flexShrink: 1 },
  link: { fontSize: 14, fontWeight: '600', color: tokens.colors.accent, paddingVertical: 12 },
});
