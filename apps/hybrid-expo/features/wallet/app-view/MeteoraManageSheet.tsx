import { usePositionsRecovery } from '@/features/meteora/use-positions-recovery';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, ScrollView, TextInput, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import { useMeteoraSheet } from '@/features/meteora/use-meteora-sheet';
import { invalidateManageSnapshot, loadManageSnapshot } from '@/features/meteora/meteora.manage-snapshot';
import { RemoveUnavailable, depositSide, localDepositReview, localManageReview, MANAGE_SNAPSHOT_TTL_MS, type ManageSnapshot } from '@/features/meteora/meteora.manage-local';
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
  manageSwipeLabel, manageAmountsUsd, manageNetUsd, netWalletAmounts, reviewForSwipe,
  MANAGE_FEE_LIMIT_SOL, reviewedMovement, wrappedSol, type AddReview, type ManageTab, type ManageReview, type ManageStrip,
} from './meteora-manage';

type Display = {
  scope: string;
  request: object;
  snapshot?: ManageSnapshot;
  prices?: { mint: string; usdPrice: number | null }[];
  pricing?: boolean;
  error?: string;
};

function remainingMs(asOf: string) {
  const age = Date.now() - Date.parse(asOf);
  return age >= 0 && age < MANAGE_SNAPSHOT_TTL_MS ? MANAGE_SNAPSHOT_TTL_MS - age : 0;
}

function BreakdownRow({ title, amounts, estimate, prices, symbols }: {
  title: string;
  amounts: Record<string, string>;
  estimate: ManageReview['estimate'];
  prices: Display['prices'];
  symbols: Record<string, string>;
}) {
  const units = formatManageAmounts(amounts, estimate, symbols, false);
  const value = dollars(manageAmountsUsd(estimate, prices ?? [], amounts));
  return <View accessible accessibilityLabel={[title, units, value === '—' ? 'USD unavailable' : value].join(', ')}
    style={{ gap: 4 }}>
    <View style={[styles.row, { flexWrap: 'wrap' }]}>
      <Text style={styles.netLabel}>{title}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
    <Text style={styles.caption}>{units}</Text>
  </View>;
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
  const { visible } = useMeteoraSheet();
  const [display, setDisplay] = useState<Display>();
  const [checked, setChecked] = useState<{ selection: object; review: ManageReview | AddReview }>();
  const [strip, setStrip] = useState<ManageStrip & { signature?: string; explorer?: string }>();
  const [progress, setProgress] = useState<MeteoraExecutionUpdate>();
  const submitting = useRef(false);
  const key = JSON.stringify([manageSelectionKey(walletAddress, position, option, preset),
    position.lowerBinId, position.upperBinId, adding && amountX, adding && amountY]);
  const blocked = stale || loading || !!error || freshness?.state === 'stale' || !pool || !freshness
    || pool.address !== position.poolAddress || !wallet.connected || wallet.address !== walletAddress || !pool.approvedByMeteora;
  const running = progress !== undefined;
  const locked = !!strip || running;
  const recovery = usePositionsRecovery(walletAddress, locked);
  const verifying = recovery.blocked || recovery.syncingPositions.includes(position.address);
  const active = visible && !blocked && !locked;
  const scope = JSON.stringify([walletAddress, position.poolAddress, position.address, position.lowerBinId, position.upperBinId]);
  const positionRef = useRef(position);
  useLayoutEffect(() => { positionRef.current = position; }, [position]);
  const snapshotRequest = useMemo(() => ({ scope, pool, visible, blocked, nonce }), [scope, pool, visible, blocked, nonce]);
  const held = display?.scope === scope ? display : undefined;
  const snapshot = held?.snapshot;
  const prices = held?.pricing ? undefined : held?.prices;

  // No action, percentage or input dependencies. Only the visible position polls.
  const lastScope = useRef<string | null>(null);
  useEffect(() => {
    if (!active || !pool) return;
    let cancelled = false;
    const baseMints = [...new Set([pool.tokenX.address, pool.tokenY.address, wrappedSol])];
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh(force: boolean) {
      let delay = 30_000;
      try {
        // Start display pricing alongside the position read. Neither a slow
        // price feed nor an unavailable reward price should hold up the tabs.
        const basePrices = fetchTokenPrices(baseMints).catch(() => ({ prices: [] }));
        const row = positionRef.current;
        const next = await loadManageSnapshot(walletAddress, row, force);
        if (cancelled || submitting.current) return;
        if (next.wallet !== walletAddress || next.poolAddress !== row.poolAddress || next.positionAddress !== row.address ||
          next.data.lowerBinId !== row.lowerBinId || next.data.upperBinId !== row.upperBinId) {
          throw new Error('Refresh the selected position.');
        }
        if (!force) delay = Math.max(0, remainingMs(next.asOf) - 30_000);
        if (!remainingMs(next.asOf)) throw new Error('Estimate expired. Retry to update the amounts.');
        setDisplay(previous => ({ scope, request: snapshotRequest, snapshot: next, pricing: true,
          prices: previous?.scope === scope ? previous.prices : undefined }));
        const extra = Object.keys(next.mintDecimals).filter(mint => !baseMints.includes(mint));
        void Promise.all([basePrices, extra.length ? fetchTokenPrices(extra).catch(() => ({ prices: [] })) : { prices: [] }])
          .then(([base, rewards]) => {
            if (!cancelled && !submitting.current) setDisplay(current =>
              current?.snapshot === next ? { ...current, pricing: false, prices: [...base.prices, ...rewards.prices] } : current);
          });
      } catch (reason) {
        if (!cancelled && !submitting.current) setDisplay(previous => ({
          ...(previous?.scope === scope ? previous : undefined), scope, request: snapshotRequest, error: meteoraPreparationErrorMessage(reason),
        }));
      }
      if (!cancelled && !submitting.current) timer = setTimeout(() => void refresh(true), delay);
    }
    void refresh(lastScope.current === scope);
    lastScope.current = scope;
    return () => { cancelled = true; clearTimeout(timer); };
  }, [active, scope, snapshotRequest, pool, walletAddress]);

  const balanceRequest = useMemo(() => ({ pool, walletAddress, active, nonce }), [pool, walletAddress, active, nonce]);
  useEffect(() => {
    if (!active || !pool || !form.getWalletBalances) return;
    let cancelled = false;
    const native = pool.tokenX.address === wrappedSol || pool.tokenY.address === wrappedSol;
    void Promise.all([
      form.getWalletBalances(pool, walletAddress).catch(() => null),
      native && form.getNativeBalance ? form.getNativeBalance(walletAddress).catch(() => null) : null,
    ]).then(([tokens, sol]) => {
      if (!cancelled && !submitting.current) setBalances({
        request: balanceRequest,
        x: pool.tokenX.address === wrappedSol ? sol : tokens?.x ?? null,
        y: pool.tokenY.address === wrappedSol ? sol : tokens?.y ?? null,
      });
    });
    return () => { cancelled = true; };
  }, [pool, walletAddress, active, balanceRequest]);

  const selection = useMemo(() => ({ key, pool, freshness, nonce }), [key, pool, freshness, nonce]);
  const sideAllowed = adding && snapshot && Number.isSafeInteger(snapshot.activeBinId)
    ? depositSide(snapshot.activeBinId, snapshot.data.lowerBinId, snapshot.data.upperBinId) : undefined;
  const known = checked?.selection === selection ? checked.review : undefined;
  const local = useMemo(() => {
    if (empty || !snapshot || !pool) return {};
    try {
      return { review: option === 'add' ? localDepositReview(snapshot, pool, amountX, amountY, balances)
        : localManageReview(snapshot, pool, option, preset) };
    } catch (reason) {
      if (reason instanceof RemoveUnavailable) return { error: reason.message, unavailable: reason.reason };
      const message = meteoraPreparationErrorMessage(reason);
      return { error: option === 'claim' && /no fee|no reward/i.test(message) ? 'Nothing to claim yet.' : message };
    }
  }, [empty, snapshot, pool, option, preset, amountX, amountY, balances]);
  // A refresh can invalidate a previously priced amount, e.g. a new active bin
  // or a position emptied elsewhere. Keep any in-progress receipt intact.
  const review = !locked && local.error ? undefined : known ?? local.review;
  const asOf = review?.estimate.asOf ?? snapshot?.asOf;
  const [expired, setExpired] = useState<string>();
  useEffect(() => {
    if (!active || !asOf) return;
    const timer = setTimeout(() => {
      if (known) setChecked(undefined);
      else setExpired(asOf);
    }, remainingMs(asOf));
    return () => clearTimeout(timer);
  }, [active, asOf, known]);
  const staleEstimate = asOf && (expired === asOf || !remainingMs(asOf));
  const failure = held?.error ?? (staleEstimate ? 'Estimate expired. Retry to update the amounts.' : local.error);
  const previousEstimate = !!failure || blocked || held?.request !== snapshotRequest;
  const noLiquidity = !staleEstimate && local.unavailable === 'empty';
  const ready = active && !verifying && !!review && !previousEstimate && (!adding || !form.getWalletBalances || balances?.request === balanceRequest);
  // A new read timestamp alone must not interrupt a gesture. Bind consent to
  // the chosen action, token amounts, shares to burn, transaction count and actual costs.
  const estimate = review?.estimate;
  const detail = review && 'remaining' in review.estimate ? review.estimate : undefined;
  const net = estimate && prices ? manageNetUsd(estimate, prices) : undefined;
  // A pending price must not briefly flip a net cost to a credit and cancel
  // an otherwise unchanged gesture. Never show those old prices.
  const consentNet = held?.pricing && estimate && held.prices ? manageNetUsd(estimate, held.prices) : net;
  const consentKey = JSON.stringify([key, estimate?.tokenDeltas, estimate?.mintDecimals,
    detail?.principal, detail?.fees, detail?.rewards,
    estimate?.networkLamports, estimate?.rentRequiredLamports, estimate?.rentReturnedLamports,
    estimate?.temporaryRentLamports, detail?.positionShares, detail?.transactionCount, !!known, consentNet != null && consentNet < 0]);
  const request = useMemo(() => ({ selection, consentKey, ready }), [selection, consentKey, ready]);
  // A background/foreground round trip cannot restore an interrupted approval.
  const session = useMemo(() => ({ selection, visible, blocked, verifying }), [selection, visible, blocked, verifying]);
  const activeRequest = useRef<object | null>(null);
  const liveSelection = useRef<object | null>(null);
  useLayoutEffect(() => {
    activeRequest.current = ready ? request : null;
    liveSelection.current = visible && !blocked && !verifying ? session : null;
    return () => { activeRequest.current = null; liveSelection.current = null; };
  }, [ready, request, visible, blocked, verifying, session]);

  async function confirm() {
    if (submitting.current || activeRequest.current !== request || !ready || !review || !pool || !freshness) return;
    if (!remainingMs(review.estimate.asOf)) { retryQuote(); return; }
    activeRequest.current = null;
    submitting.current = true;
    setProgress({ state: 'preparing', message: 'Checking position…' });
    const selected = positionRef.current;
    let result;
    let published = false;
    const publish = (fresh: ManageReview | AddReview, signature?: string) => {
      if (published) return;
      published = true;
      invalidateManageSnapshot();
      meteoraPositionSync.managed(walletAddress, selected, option, signature,
        option === 'add' || option === 'remove' ? reviewedMovement(fresh.estimate, pool) : undefined);
      notifyWalletDataChanged();
    };
    let fresh: ManageReview | AddReview;
    try {
      const context = buildMeteoraPrepareContext(pool, freshness, walletRef.current, () => walletRef.current);
      const isCurrent = () => liveSelection.current === session && walletRef.current.connected && walletRef.current.address === walletAddress;
      const next = await reviewForSwipe({
        actions, context, position: selected, option, preset, amountX, amountY, balances,
        displayed: review, costsKnown: !!known, isCurrent,
        getBalance: async address => {
          if (!form.getNativeBalance) throw new Error('SOL balance unavailable.');
          return form.getNativeBalance(address);
        },
      });
      if (!isCurrent()) return;
      fresh = next.review;
      setChecked({ selection, review: fresh });
      if (next.changed) return;
      const update = (step: MeteoraExecutionUpdate) => {
        setProgress(step);
        if (step.confirmedMutation) publish(fresh, step.confirmedMutation.signature);
      };
      result = 'tokenXAtomic' in fresh.preview
        ? await next.actions.executeAdd(context, fresh.preview, update)
        : 'removeBps' in fresh.preview
          ? await next.actions.executeRemove(context, fresh.preview, update)
          : await next.actions.executeClaim(context, fresh.preview, update);
    } catch (reason) {
      setStrip(manageStrip(published ? 'syncing' : 'thrown', { option, preset, message: meteoraPreparationErrorMessage(reason) }));
      return;
    } finally {
      setProgress(undefined);
      submitting.current = false;
    }
    setStrip({ ...manageStrip(result.state, { option, preset, message: result.message }),
      signature: result.signature, explorer: result.explorerUrl });
    const confirmed = result.state === 'confirmed' || result.state === 'syncing';
    if (confirmed) publish(fresh, result.signature);
    else if (manageOutcome(result).reload && !published) invalidateManageSnapshot();
    if (!published && manageOutcome(result).reload) onChanged();
  }

  const symbols = pool ? { [pool.tokenX.address]: pool.tokenX.symbol, [pool.tokenY.address]: pool.tokenY.symbol } : {};
  function retryQuote() {
    setStrip(undefined);
    setNonce(n => n + 1);
    if (blocked) { retry(); onChanged(); }
  }
  const completed = strip?.buttons === 'close';
  const panel = running || completed || strip?.locked;
  const positionUsd = estimate && manageAmountsUsd(estimate, prices ?? [], estimate.tokenDeltas);
  const liquidity = option === 'close'
    ? detail && manageAmountsUsd(detail, prices ?? [], detail.principal)
    : !stale ? position.balances?.totalUsd : null;
  const hasRewards = detail && Object.values(detail.rewards).some(raw => BigInt(raw) > 0n);
  const rent = estimate ? { [wrappedSol]: estimate.rentReturnedLamports } : undefined;
  const fee = estimate && known
    ? 'Fee ' + formatManageAmounts({ [wrappedSol]: estimate.networkLamports }, estimate, symbols, false)
    : 'Fee up to ' + MANAGE_FEE_LIMIT_SOL + ' SOL';
  const stays = detail && prices ? manageAmountsUsd(detail, prices, detail.remaining) : null;
  const costs = <View style={{ gap: 8 }}>
    {option === 'close' && estimate && rent && <Text style={styles.caption}>
      Position + fees{hasRewards ? ' + rewards' : ''} {dollars(positionUsd)}   +   Rent back {formatManageAmounts(rent, estimate, symbols, false)}
    </Text>}
    {option === 'remove' && stays != null && <Text style={styles.caption}>{dollars(stays)} stays in this position</Text>}
    <View style={[styles.row, { flexWrap: 'wrap' }]}>
      <Text style={styles.netLabel}>{net == null ? 'Wallet estimate' : net < 0 ? (adding ? 'You pay' : 'Net cost') : 'To your wallet'}
        {estimate && <Text style={styles.fee}>  ·  {fee}</Text>}
      </Text>
      <Text style={styles.net}>{!estimate || !prices ? '—' : net == null ? 'USD unavailable' : '≈ ' + dollars(Math.abs(net))}</Text>
    </View>
    {adding && known && estimate && rent && estimate.rentReturnedLamports !== '0' && <Text style={styles.caption}>
      Includes {formatManageAmounts(rent, estimate, symbols, false)} returned from the wrapped SOL account
    </Text>}
    {known && estimate && estimate.rentRequiredLamports !== '0' && <Text style={styles.caption}>
      Includes account rent of {formatManageAmounts({ [wrappedSol]: estimate.rentRequiredLamports }, estimate, symbols, false)}
    </Text>}
    {estimate && prices && net == null && <Text style={styles.caption}>{formatManageAmounts(netWalletAmounts(estimate), estimate, symbols)}</Text>}
  </View>;
  const swipeLabel = verifying ? 'Checking transaction…' : empty ? 'Enter an amount'
    : noLiquidity ? 'No liquidity to remove'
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
            <View style={[styles.row, { flexWrap: 'wrap' }]}>
              {pool && <PairIcons pool={pool} size={32} />}
              <View style={{ flexGrow: 1, flexBasis: 140, gap: 4 }}>
                <Text style={styles.pair}>{pool?.pair ?? position.poolName}</Text>
                <Text style={styles.caption}>{shortPosition(position.address)}
                  {pool ? ' · ' + (pool.baseFeePct == null ? '' : pool.baseFeePct + '% · ') + 'Bin ' + pool.binStep : ''}
                </Text>
                <Text style={styles.caption}>{rangeLabel(position.minPrice, position.maxPrice)}</Text>
              </View>
              <Text style={[styles.pair, { flexShrink: 1 }]}
                accessibilityLabel={'Position liquidity, ' + (liquidity == null ? 'USD unavailable' : dollars(liquidity))}>
                {dollars(liquidity)}
              </Text>
            </View>
              <View style={styles.tabs}>
                {(['add', 'claim', 'remove', 'close'] as const).map(id =>
                  <Pressable key={id} accessibilityRole="tab" disabled={locked} accessibilityState={{ selected: option === id }}
                    style={[styles.tab, option === id && styles.chosen]} onPress={() => setOption(id)}>
                    <Text style={[styles.label, option === id && styles.active]}>{id[0].toUpperCase() + id.slice(1)}</Text>
                  </Pressable>)}
              </View>
              {option === 'remove' && !noLiquidity && <View style={styles.tabs}>
                {[25, 50, 75].map(n => <Pressable key={n} accessibilityRole="button" disabled={locked}
                  accessibilityState={{ selected: preset === n }} style={[styles.tab, preset === n && styles.chosen]}
                  onPress={() => setPreset(n)}><Text style={[styles.label, preset === n && styles.active]}>{n}%</Text></Pressable>)}
              </View>}
              {adding && pool && <>
                {(['x', 'y'] as const).map(side => {
                  // If price crossed during entry, preserve the invalid amount for correction.
                  const input = side === 'x' ? amountX : amountY;
                  if (sideAllowed && sideAllowed !== 'both' && sideAllowed !== side && !input) return null;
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
                        value={input} onChangeText={side === 'x' ? setAmountX : setAmountY}
                        style={styles.input} />
                    </View>
                    <View style={styles.row}>
                      <Text style={styles.caption}>{balances?.[side] != null ? `Available ${balances[side]} ${token.symbol}` : ''}</Text>
                      {value != null && <Text style={styles.caption}>{dollars(Math.abs(value))}</Text>}
                    </View>
                  </View>;
                })}
                <Text style={styles.caption}>Spot · {sideAllowed === 'x' ? pool.tokenX.symbol + ' only' :
                  sideAllowed === 'y' ? pool.tokenY.symbol + ' only' : 'Current range'}</Text>
              </>}
              {!locked && ((blocked && !loading) || failure) ? <View>
                <Text accessibilityLiveRegion="polite" style={styles.caption}>{failure ?? 'Wallet or pool data unavailable. Refresh to continue.'}</Text>
                {(!local.unavailable || held?.error || staleEstimate || blocked) &&
                  <Pressable accessibilityRole="button" onPress={retryQuote}><Text style={styles.link}>{failure === 'Nothing to claim yet.' ? 'Check for fees' : 'Retry'}</Text></Pressable>}
              </View> : !empty && !estimate && !locked ? <View style={styles.row}>
                <ActivityIndicator color={tokens.colors.accent} /><Text style={styles.caption}>Estimating…</Text>
              </View> : null}
              {detail && (option === 'close' || option === 'claim') && <View style={styles.slab}>
                {option === 'close' && <BreakdownRow title="Liquidity" amounts={detail.principal}
                  estimate={detail} prices={prices} symbols={symbols} />}
                <BreakdownRow title="Unclaimed fees" amounts={detail.fees} estimate={detail} prices={prices} symbols={symbols} />
                {hasRewards && <BreakdownRow title="Rewards" amounts={detail.rewards}
                  estimate={detail} prices={prices} symbols={symbols} />}
              </View>}
              {!adding && estimate && pool && Object.values(estimate.tokenDeltas).some(raw => BigInt(raw) > 0n) && <>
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
                        <Text style={styles.caption}>{dollars(value)}</Text>
                      </View>;
                    })}
                  </View>
                  {option === 'remove' && <Text style={styles.caption}>Unclaimed fees stay in your position.</Text>}
                  {option === 'claim' && net != null && net < 0 && <Text style={styles.warning} accessibilityLiveRegion="polite">
                    {known ? 'Claiming costs ' : 'Claiming may cost up to '}{dollars(-net)} more than you receive. You can wait for more fees.
                  </Text>}
              </>}
          </ScrollView>
          <View style={styles.footer}>
            {!locked && estimate && previousEstimate && <Text style={styles.caption}>Previous estimate</Text>}
            {verifying && recovery.notice}
            {strip?.buttons === 'retry' ? <View accessibilityLiveRegion="polite">
              <Text style={styles.caption}>{strip.message}</Text>
              <Pressable accessibilityRole="button" onPress={retryQuote}><Text style={styles.link}>Retry</Text></Pressable>
            </View> : ready && !!known && <Text accessibilityLiveRegion="polite" style={styles.caption}>
              {detail && detail.transactionCount > 1
                ? detail.transactionCount + ' transactions to approve. Each settles separately.'
                : 'Amounts updated. Review before swiping.'}
            </Text>}
            {costs}
            {/* Retire native accessibility handlers with the consent they were issued for.
                The shared control otherwise forwards delayed taps to its latest callback. */}
            <SwipeToConfirm key={ready ? consentKey : 'disabled'} consentKey={consentKey}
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
