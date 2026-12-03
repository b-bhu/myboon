/**
 * Wallet app view — Polymarket top block and Deposit | Withdraw strip
 * (issue #772, design wallet.html frame "8. App view > Polymarket ·
 * Positions", AppStats + .strip).
 *
 * Three cells under the app view header: "Cash available", "Open positions"
 * and "Total P&L", from the Polymarket slot of the wallet summary with
 * polymarket-top.ts. The view makes its own useWalletSummary call — the
 * server caches the summary (#764), so a second call is accepted, as on
 * MeteoraAppTop. Under the cells sits the Deposit | Withdraw strip, wired by
 * PolymarketAppView to the existing modals (Deposit opens only when
 * accountState === 'ready'; Withdraw keeps the hook's Solana connection
 * sheet). #820 would replace these with Move — not this issue.
 *
 * States (same pattern as MeteoraAppTop, issues #865/#864): loading with no
 * summary yet → a skeleton block, no numbers, strip still shown. Failed
 * with no summary, or the Polymarket slot unavailable with no figures →
 * "Couldn't load Polymarket" with the funds-are-safe line and a gold Retry
 * that calls the hook's retry, cells showing NO_DATA. A retry from a failed
 * state keeps the banner and the dashes — the skeleton is only the first
 * load — and shows a small spinner on the button while it runs. A refresh
 * failing after a good summary keeps the last figures on screen, dimmed
 * (design ".held" 60%), under the shared "Updating Polymarket" banner with
 * the held numbers' age (AppUpdatingBanner, #864) — never blanked. Not
 * connected, or no addresses at all (the hook made no call): nothing
 * renders, strip included.
 */

import { memo } from 'react';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useWalletSummary } from '@/features/wallet/useWalletSummary';
import { semantic, tokens } from '@/theme';
import { NO_DATA } from '@/lib/format';
import { polymarketTopFigures } from './polymarket-top';
import { appIsStale, staleAgeText } from './app-stale';
import { AppUpdatingBanner } from './AppUpdatingBanner';

/** Mock BR.polymarket: the Polymarket brand outline and label colour. */
const POLY_BRAND = '#5B84FF';

export const PolymarketAppTop = memo(function PolymarketAppTop({
  solana,
  evm,
  onDeposit,
  onWithdraw,
}: {
  /** Solana address the summary route expects; Polymarket itself is EVM. */
  solana: string | null;
  /** Polymarket deposit wallet the summary route expects (#729, #1005). */
  evm: string | null;
  /** Open the existing DepositModal — PolymarketAppView gates it on ready. */
  onDeposit: () => void;
  /** Run the existing handleWithdrawPress flow (sheet then modal). */
  onWithdraw: () => void;
}) {
  const { summary, loading, error, retry } = useWalletSummary(solana, evm);

  // One retry at a time: tapping Retry while a retry runs does nothing.
  const retryOnce = () => {
    if (loading) return;
    retry();
  };

  // No addresses at all: the hook made no call, nothing to show.
  if (!summary && !loading && error === null) return null;

  // Not connected: no account at the venue, render nothing.
  if (summary?.apps.polymarket.status === 'not_connected') return null;

  // Loading with no summary yet and no error yet: the first load — skeleton
  // cells, no numbers, strip still shown. A retry from a failed state keeps
  // the banner and the dashes instead (#865).
  if (!summary && loading && error === null) {
    return (
      <View style={styles.root}>
        <Skeleton />
        <ActionStrip onDeposit={onDeposit} onWithdraw={onWithdraw} />
      </View>
    );
  }

  // Failed with no summary (the hook returned an error and nothing else),
  // or the Polymarket slot itself failing with no figures to show: the same
  // banner over NO_DATA cells as MeteoraAppTop. The failure render needs no
  // slot: when the summary call itself fails, the banner and dashes stand
  // in for the whole block.
  const poly = summary?.apps.polymarket ?? null;
  const failedNoFigures =
    (!summary && error !== null) ||
    (poly?.status === 'unavailable' && poly.valueUsd === null);

  if (!failedNoFigures && !poly) return null;

  const figures = polymarketTopFigures(summary);
  // A refresh failing after a good summary holds the figures (the hook never
  // blanks them); they stay dimmed under the "Updating Polymarket" banner
  // with the held numbers' age (#864). The failed state keeps the design's
  // plain dashes instead — no held dimming there.
  const stale = appIsStale(summary, error, 'polymarket');
  const ageText = summary ? staleAgeText(summary.fetchedAt, Date.now()) : '';
  const pnl = summary?.apps.polymarket.summary?.totalPnlUsd ?? null;
  const pnlTone = pnl === null ? null : pnl < 0 ? 'down' : 'up';

  const cells = [
    { label: 'Cash available', value: figures?.cashAvailable ?? NO_DATA, tone: null },
    { label: 'Open positions', value: figures?.openPositions ?? NO_DATA, tone: null },
    { label: 'Total P&L', value: figures?.totalPnl ?? NO_DATA, tone: pnlTone },
  ];

  return (
    <View style={styles.root}>
      {failedNoFigures ? (
        <FailureBanner retrying={loading} onRetry={retryOnce} />
      ) : stale ? (
        <AppUpdatingBanner name="Polymarket" ageText={ageText} loading={loading} onRetry={retryOnce} />
      ) : null}
      <View style={[styles.stats, stale && styles.held]}>
        {cells.map((cell) => (
          <View key={cell.label} style={styles.cell}>
            <Text style={styles.label}>{cell.label}</Text>
            <Text
              style={[
                styles.value,
                cell.tone === 'down' && styles.valueDown,
                cell.tone === 'up' && styles.valueUp,
              ]}
            >
              {cell.value}
            </Text>
          </View>
        ))}
      </View>
      <ActionStrip onDeposit={onDeposit} onWithdraw={onWithdraw} />
    </View>
  );
});

/** Design ".stats" skeleton: two bars per cell, no numbers. */
function Skeleton() {
  return (
    <View style={styles.stats}>
      {[0, 1, 2].map((cell) => (
        <View key={cell} style={styles.cell}>
          <View style={styles.skeletonLabel} />
          <View style={styles.skeletonValue} />
        </View>
      ))}
    </View>
  );
}

/** Mock ".bn" failure banner: "Couldn't load Polymarket" + funds line + gold Retry. */
function FailureBanner({
  retrying,
  onRetry,
}: {
  retrying: boolean;
  onRetry: () => void;
}) {
  return (
    <View style={styles.banner}>
      <MaterialIcons name="error-outline" size={20} color={semantic.sentiment.negative} />
      <View style={styles.bannerCopy}>
        <Text style={styles.bannerTitle}>{"Couldn't load Polymarket"}</Text>
        <Text style={styles.bannerLine}>
          {'The numbers here may be out of date. Your funds are not affected.'}
        </Text>
      </View>
      <Pressable
        onPress={onRetry}
        accessibilityRole="button"
        accessibilityLabel="Retry Polymarket"
        hitSlop={8}
        style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
      >
        {retrying ? (
          <ActivityIndicator size="small" color={tokens.colors.primaryDim} />
        ) : (
          <Text style={styles.retryLabel}>{'Retry →'}</Text>
        )}
      </Pressable>
    </View>
  );
}

/**
 * Mock ".strip": two equal columns, 8px gap; Deposit = the Polymarket brand
 * outline and label (BR.polymarket), Withdraw = the ".sbtn.sec" hairline.
 * Buttons 48 tall, radius 6, 15px semibold, 8px between icon and label.
 */
function ActionStrip({
  onDeposit,
  onWithdraw,
}: {
  onDeposit: () => void;
  onWithdraw: () => void;
}) {
  return (
    <View style={styles.strip}>
      <Pressable
        onPress={onDeposit}
        accessibilityRole="button"
        accessibilityLabel="Deposit"
        style={({ pressed }) => [styles.sbtn, styles.sbtnDeposit, pressed && styles.pressed]}
      >
        <MaterialIcons name="south" size={16} color={POLY_BRAND} />
        <Text style={[styles.sbtnLabel, styles.sbtnDepositLabel]}>Deposit</Text>
      </Pressable>
      <Pressable
        onPress={onWithdraw}
        accessibilityRole="button"
        accessibilityLabel="Withdraw"
        style={({ pressed }) => [styles.sbtn, styles.sbtnWithdraw, pressed && styles.pressed]}
      >
        <MaterialIcons name="north" size={16} color={semantic.text.primary} />
        <Text style={styles.sbtnLabel}>Withdraw</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // Meteora's root adds marginTop for its shell mount; this block is the
  // first child of PolymarketAppView's padded, gapped content, so no margin.
  root: { gap: 8 },
  // Design ".stats": card, hairline edge, radius 8, pad 12 — three cells.
  stats: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: tokens.colors.surface,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: tokens.colors.borderMuted,
    padding: 12,
  },
  // Design ".held": the held figures dim to 60% while a refresh retries.
  held: { opacity: 0.6 },
  cell: { flex: 1, minWidth: 0, gap: 4 },
  // Design ".stats .lab": mono caps label.
  label: {
    color: semantic.text.dim,
    fontFamily: 'monospace',
    fontSize: 10.5,
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
  // Design ".stats b": mono 600 15.
  value: { color: semantic.text.primary, fontFamily: 'monospace', fontSize: 15, fontWeight: '600' },
  // Design ".up"/".dn": the signed P&L alone carries the direction colour.
  valueUp: { color: semantic.sentiment.positive },
  valueDown: { color: semantic.sentiment.negative },
  skeletonLabel: {
    width: 64,
    height: 10,
    borderRadius: 4,
    backgroundColor: semantic.background.lift,
  },
  skeletonValue: {
    width: 56,
    height: 16,
    borderRadius: 4,
    backgroundColor: semantic.background.lift,
  },
  // Design ".bn": hairline box with the pink warn icon and gold Retry.
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    backgroundColor: tokens.colors.surface,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: tokens.colors.borderMuted,
    padding: 12,
  },
  // Design ".bn p": title on its line, the funds note dim under it.
  bannerCopy: { flex: 1, gap: 2 },
  bannerTitle: { color: semantic.text.primary, fontSize: 14, fontWeight: '600' },
  bannerLine: { color: semantic.text.dim, fontSize: 12 },
  pressed: { opacity: 0.82 },
  retry: { paddingVertical: 2 },
  // Design ".fix": gold, 12.
  retryLabel: {
    color: tokens.colors.primaryDim,
    fontSize: 12,
    fontWeight: '600',
  },
  // Mock ".strip": two equal columns, 8px gap.
  strip: { flexDirection: 'row', gap: 8 },
  // Mock ".sbtn": 48 tall, radius 6, 15px semibold, 8px icon-to-label gap.
  sbtn: {
    flex: 1,
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 6,
    borderWidth: 1,
  },
  // Deposit: Polymarket brand outline and label (mock BR.polymarket).
  sbtnDeposit: { borderColor: POLY_BRAND },
  sbtnDepositLabel: { color: POLY_BRAND },
  // Withdraw: mock ".sbtn.sec" hairline and primary ink.
  sbtnWithdraw: { borderColor: tokens.colors.borderMuted },
  sbtnLabel: { color: semantic.text.primary, fontSize: 15, fontWeight: '600' },
});
