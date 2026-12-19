import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, ScrollView, TextInput, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import type { MeteoraExecutionUpdate } from '@/features/meteora/meteora.form';
import { MeteoraTransactionProgress } from '@/features/meteora/components/MeteoraTransactionProgress';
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
  reviewDeposit, reviewedMovement, wrappedSol, type AddReview, type ManageTab, type ManageReview, type ManageStrip,
} from './meteora-manage';

type Quote = {
  key: string;
  request: object;
  review?: ManageReview | AddReview;
  prices?: { mint: string; usdPrice: number | null }[];
  error?: string;
  updated?: boolean;
};

function remainingMs(asOf: string) {
  const age = Date.now() - Date.parse(asOf);
  return age >= 0 && age < 30_000 ? 30_000 - age : 0;
}

export function MeteoraManageSheet({ walletAddress, position, stale, onClose, onChanged, initialOption = 'close' }: {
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
  const [balances, setBalances] = useState<{ request: object; x: string | null; y: string | null }>();
  const adding = option === 'add';
  const empty = adding && !amountX && !amountY;
  const [preset, setPreset] = useState(50);
  const [nonce, setNonce] = useState(0);
  const [quote, setQuote] = useState<Quote>();
  const [strip, setStrip] = useState<ManageStrip & { signature?: string; explorer?: string }>();
  const [progress, setProgress] = useState<MeteoraExecutionUpdate>();
  const submitting = useRef(false);
  const key = JSON.stringify([manageSelectionKey(walletAddress, position, option, preset),
    position.lowerBinId, position.upperBinId, adding && amountX, adding && amountY]);
  const blocked = stale || loading || !!error || freshness?.state === 'stale' || !pool || !freshness
    || pool.address !== position.poolAddress || !wallet.connected || wallet.address !== walletAddress || !pool.approvedByMeteora;
  const running = progress !== undefined;
  const balanceRequest = useMemo(() => ({}), [pool, walletAddress, adding, blocked, nonce]);
  const paused = running || !!strip || blocked || empty || (adding && !!form.getWalletBalances && balances?.request !== balanceRequest);
  // Invalidate consent immediately, even if a selection is changed and then restored.
  const request = useMemo(() => ({}), [key, nonce, paused, pool, freshness, position, balances]);
  const selected = quote?.key === key ? quote : undefined;
  const ready = !paused && selected?.request === request && !!selected.review && !selected.error;
  const activeRequest = useRef<object | null>(null);
  useLayoutEffect(() => {
    activeRequest.current = ready ? request : null;
    return () => { activeRequest.current = null; };
  }, [ready, request]);
  const failure = selected?.request === request ? selected.error : undefined;
  const review = selected?.review;
  const estimate = review?.estimate;
  const prices = selected?.prices;
  const net = estimate && prices ? manageNetUsd(estimate, prices) : undefined;
  // Reuse the chart's verified read or start it alongside the balances.
  // This needs no deposit amount. Quoting handles failures and execution reads again.
  useEffect(() => {
    if (!adding || blocked) return;
    void form.getPositionBins?.({
      address: position.address, poolAddress: position.poolAddress, walletAddress,
      lowerBinId: position.lowerBinId, upperBinId: position.upperBinId,
    }).catch(() => undefined);
  }, [adding, blocked, position.address, position.poolAddress, position.lowerBinId, position.upperBinId, walletAddress]);
  useEffect(() => {
    if (!adding || !pool || blocked || !form.getWalletBalances) return;
    let cancelled = false;
    const native = pool.tokenX.address === wrappedSol || pool.tokenY.address === wrappedSol;
    void Promise.all([
      form.getWalletBalances(pool, walletAddress).catch(() => null),
      native && form.getNativeBalance ? form.getNativeBalance(walletAddress).catch(() => null) : null,
    ]).then(([tokens, sol]) => {
      if (!cancelled) setBalances({
        request: balanceRequest,
        x: pool.tokenX.address === wrappedSol ? sol : tokens?.x ?? null,
        y: pool.tokenY.address === wrappedSol ? sol : tokens?.y ?? null,
      });
    });
    return () => { cancelled = true; };
  }, [pool, walletAddress, adding, blocked, balanceRequest]);

  useEffect(() => {
    if (paused || !pool || !freshness) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const context = buildMeteoraPrepareContext(pool, freshness, walletRef.current, () => walletRef.current);
    const load = () => option === 'add'
      ? reviewDeposit(actions, context, position, amountX, amountY, balances)
      : reviewManage(actions, context, position, option, preset, async address => {
          if (!form.getNativeBalance) throw new Error('SOL balance unavailable.');
          return form.getNativeBalance(address);
        });
    const start = setTimeout(() => {
      // Price the known mints while the SDK verifies ownership and builds the quote.
      const mints = [pool.tokenX.address, pool.tokenY.address, wrappedSol];
      const priceRead = fetchTokenPrices(mints).catch(() => ({ prices: [] }));
      void load().then(async next => {
        if (cancelled) return;
        const extra = Object.keys(netWalletAmounts(next.estimate)).filter(mint => !mints.includes(mint));
        const [base, rewards] = await Promise.all([priceRead,
          extra.length ? fetchTokenPrices(extra).catch(() => ({ prices: [] })) : { prices: [] }]);
        const prices = [...base.prices, ...rewards.prices];
        if (cancelled) return;
        const expires = remainingMs(next.estimate.asOf);
        // A stale response must stop here instead of immediately requesting another.
        if (!expires) throw new Error('Estimate expired. Retry to update the amounts.');
        setQuote(previous => ({ key, request, review: next, prices,
          updated: previous?.key === key && !!previous.review }));
        timer = setTimeout(() => {
          if (!cancelled && !submitting.current) setNonce(n => n + 1);
        }, expires);
      }).catch(reason => {
        if (cancelled) return;
        const message = meteoraPreparationErrorMessage(reason);
        setQuote(previous => ({
          ...(previous?.key === key ? previous : undefined), key, request,
          error: option === 'claim' && /no fee|no reward/i.test(message) ? 'Nothing to claim yet.' : message,
        }));
      });
    }, adding ? 450 : 0);
    return () => { cancelled = true; clearTimeout(start); clearTimeout(timer); };
  }, [request, paused, key, position, option, preset, pool, freshness, amountX, amountY, adding, balances]);

  async function confirm() {
    if (submitting.current || activeRequest.current !== request || !ready || !review || !pool || !freshness) return;
    if (!remainingMs(review.estimate.asOf)) { setNonce(n => n + 1); return; }
    activeRequest.current = null;
    submitting.current = true;
    setProgress({ state: 'preparing', message: 'Checking position…' });
    let result;
    try {
      const context = buildMeteoraPrepareContext(pool, freshness, walletRef.current, () => walletRef.current);
      const update = (step: MeteoraExecutionUpdate) => setProgress(step);
      result = 'tokenXAtomic' in review.preview
        ? await actions.executeAdd(context, review.preview, update)
        : 'removeBps' in review.preview
          ? await actions.executeRemove(context, review.preview, update)
          : await actions.executeClaim(context, review.preview, update);
    } catch (reason) {
      const message = meteoraPreparationErrorMessage(reason);
      if (/^(?:(?:Position|Deposit) estimate changed or expired|The Meteora preview expired before submission|The transaction blockhash expired before the wallet prompt)\./.test(message)) {
        setNonce(n => n + 1);
      } else {
        setStrip(manageStrip('thrown', { option, preset, message }));
      }
      return;
    } finally {
      setProgress(undefined);
      submitting.current = false;
    }
    setStrip({ ...manageStrip(result.state, { option, preset, message: result.message }),
      signature: result.signature, explorer: result.explorerUrl });
    const confirmed = result.state === 'confirmed' || result.state === 'syncing';
    if (confirmed) meteoraPositionSync.managed(walletAddress, position, option, result.signature,
      option === 'add' || option === 'remove' ? reviewedMovement(review.estimate, pool) : undefined);
    if (manageOutcome(result).reload) onChanged();
    if (confirmed) notifyWalletDataChanged();
  }

  const symbols = pool ? { [pool.tokenX.address]: pool.tokenX.symbol, [pool.tokenY.address]: pool.tokenY.symbol } : {};
  function retryQuote() {
    setStrip(undefined);
    setNonce(n => n + 1);
    if (blocked) { retry(); onChanged(); }
  }
  const completed = strip?.buttons === 'close';
  const locked = !!strip || running;
  const panel = running || completed || strip?.locked;
  const detail = review && 'remaining' in review.estimate ? review.estimate : undefined;
  const positionUsd = estimate && prices ? manageAmountsUsd(estimate, prices, estimate.tokenDeltas) : null;
  const rent = estimate ? { [wrappedSol]: estimate.rentReturnedLamports } : undefined;
  const rentUsd = estimate && prices && rent ? manageAmountsUsd(estimate, prices, rent) : null;
  const stays = detail && prices ? manageAmountsUsd(detail, prices, detail.remaining) : null;
  const costs = <View style={{ gap: 8 }}>
    {option === 'close' && estimate && rent && <Text style={styles.caption}>
      Position + fees {positionUsd == null ? '—' : dollars(positionUsd)}   +   Rent back {rentUsd == null
        ? formatManageAmounts(rent, estimate, symbols, false) : dollars(rentUsd)}
    </Text>}
    {option === 'remove' && stays != null && <Text style={styles.caption}>{dollars(stays)} stays in this position</Text>}
    <View style={[styles.row, { flexWrap: 'wrap' }]}>
      <Text style={styles.netLabel}>{adding ? 'You pay' : net != null && net < 0 ? 'Net cost' : 'To your wallet'}
        <Text style={styles.fee}>  {adding || (net != null && net < 0) ? 'including' : 'after'} network fee{estimate && estimate.rentRequiredLamports !== '0' ? ' and rent' : ''}</Text>
      </Text>
      <Text style={styles.net}>{!estimate ? '—' : net == null ? 'USD unavailable' : '≈ ' + dollars(Math.abs(net))}</Text>
    </View>
    {estimate && net == null && <Text style={styles.caption}>{formatManageAmounts(netWalletAmounts(estimate), estimate, symbols)}</Text>}
  </View>;
  const swipeLabel = empty ? 'Enter an amount'
    : failure === 'Nothing to claim yet.' ? 'No fees to claim'
    : failure || (blocked && !loading && !locked) ? 'Estimate unavailable'
    : !ready && !locked ? estimate ? 'Updating estimate…' : 'Estimating…'
    : manageSwipeLabel(option, preset);
  return <Modal visible animationType="slide" onRequestClose={() => { if (!running) onClose(); }}>
    <SafeAreaView style={styles.screen}>
      <View style={{ flex: 1 }} accessibilityElementsHidden={!!panel} importantForAccessibility={panel ? 'no-hide-descendants' : 'auto'}>
        <View style={styles.header}>
          <MeteoraBack disabled={!!panel} onPress={onClose} />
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
              <View style={styles.tabs}>
                {(['add', 'claim', 'remove', 'close'] as const).map(id =>
                  <Pressable key={id} accessibilityRole="tab" disabled={locked} accessibilityState={{ selected: option === id }}
                    style={[styles.tab, option === id && styles.chosen]} onPress={() => setOption(id)}>
                    <Text style={[styles.label, option === id && styles.active]}>{id[0].toUpperCase() + id.slice(1)}</Text>
                  </Pressable>)}
              </View>
              {option === 'remove' && <View style={styles.tabs}>
                {[25, 50, 75].map(n => <Pressable key={n} accessibilityRole="button" disabled={locked}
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
                      <TextInput editable={!locked && !blocked} accessibilityLabel={'Add ' + token.symbol}
                        placeholder="0.00" placeholderTextColor={semantic.text.dim} keyboardType="decimal-pad"
                        value={side === 'x' ? amountX : amountY} onChangeText={side === 'x' ? setAmountX : setAmountY}
                        style={styles.input} />
                    </View>
                    <View style={styles.row}>
                      <Text style={styles.caption}>{balances?.[side] != null ? `Available ${balances[side]} ${token.symbol}` : ''}</Text>
                      {value != null && <Text style={styles.caption}>{dollars(Math.abs(value))}</Text>}
                    </View>
                  </View>;
                })}
                <Text style={styles.caption}>Spot · Current range</Text>
              </>}
              {!locked && ((blocked && !loading) || failure) ? <View>
                <Text accessibilityLiveRegion="polite" style={styles.caption}>{failure ?? 'Wallet or pool data unavailable. Refresh to continue.'}</Text>
                <Pressable accessibilityRole="button" onPress={retryQuote}><Text style={styles.link}>{failure === 'Nothing to claim yet.' ? 'Check for fees' : 'Retry'}</Text></Pressable>
              </View> : !empty && !estimate && !locked ? <View style={styles.row}>
                <ActivityIndicator color={tokens.colors.accent} /><Text style={styles.caption}>Estimating…</Text>
              </View> : null}
              {!adding && estimate && pool && <>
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
                  {option === 'remove' && <Text style={styles.caption}>Unclaimed fees stay in your position.</Text>}
                  {option === 'claim' && net != null && net < 0 && <Text style={styles.warning} accessibilityLiveRegion="polite">
                    Claiming costs {dollars(-net)} more than you receive. You can wait for more fees.
                  </Text>}
              </>}
          </ScrollView>
          <View style={styles.footer}>
            {!locked && estimate && (failure || (blocked && !loading)) && <Text style={styles.caption}>Previous estimate</Text>}
            {strip?.buttons === 'retry' ? <View accessibilityLiveRegion="polite">
              <Text style={styles.caption}>{strip.message}</Text>
              <Pressable accessibilityRole="button" onPress={retryQuote}><Text style={styles.link}>Retry</Text></Pressable>
            </View> : ready && selected?.updated && <Text accessibilityLiveRegion="polite" style={styles.caption}>Amounts updated. Review before swiping.</Text>}
            {costs}
            <SwipeToConfirm consentKey={key + estimate?.asOf}
              label={swipeLabel} accent="accent" disabled={!ready} onComplete={() => void confirm()} />
          </View>
        </KeyboardAvoidingView>
      </View>
      {panel && <View style={styles.overlay} accessibilityViewIsModal>
        <ScrollView style={styles.panel} contentContainerStyle={{ padding: 18 }}>
          <SafeAreaView edges={['bottom']}>
            {strip?.locked && !running ?
              <View style={styles.slab} accessibilityLiveRegion="polite">
                <Text style={styles.heading}>{strip.title}</Text>
                <Text style={styles.caption}>{strip.message}</Text>
                {strip.signature && <Text selectable style={styles.caption}>{strip.signature}</Text>}
                {strip.explorer && <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(strip.explorer!)}>
                  <Text style={styles.link}>View transaction ↗</Text>
                </Pressable>}
                <Pressable accessibilityRole="button" onPress={onClose}><Text style={styles.link}>Close and check position</Text></Pressable>
              </View> :
              <MeteoraTransactionProgress action={option} pair={pool?.pair ?? position.poolName}
                summary={[shortPosition(position.address), pool && 'Bin ' + pool.binStep, rangeLabel(position.minPrice, position.maxPrice), option === 'remove' && preset + '%'].filter(Boolean).join(' · ')}
                state={progress?.state ?? 'success'} completed={completed} onDismiss={onClose}
                currentStep={progress?.currentStep} totalSteps={progress?.totalSteps} costs={costs} />}
          </SafeAreaView>
        </ScrollView>
      </View>}
    </SafeAreaView>
  </Modal>;
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFillObject, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' },
  panel: { flexGrow: 0, maxHeight: '95%', backgroundColor: tokens.colors.ground, borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  netLabel: { color: semantic.text.primary, fontWeight: '600', fontSize: 13 },
  fee: { color: semantic.text.dim, fontWeight: '400', fontSize: 11 },
  net: { color: semantic.text.primary, fontWeight: '600', fontSize: 17, fontVariant: ['tabular-nums'] },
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
