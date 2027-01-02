/**
 * Wallet app view — Polymarket top block and Deposit | Withdraw strip
 * (issue #772, design wallet.html frame "8. App view > Polymarket ·
 * Positions", AppStats + .strip).
 *
 * Three cells under the app view header: "Cash available", "Open positions"
 * and "Total P&L", from the Polymarket slot of the wallet summary with
 * polymarket-top.ts. The view loads through `useWalletSummary` too — with
 * #1137 it joins the Wallet's one shared record instead of a second request.
 * Under the cells sits the Deposit | Withdraw strip, wired by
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

import { memo, type RefObject } from 'react';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { useWalletSummary } from '@/features/wallet/useWalletSummary';
import { ActionTray } from '@/components/ui/ActionTray';
import type { AccountOverview } from '@/features/polymarket/accountOverview';
import type { usePolymarketSettings } from '@/features/portfolio/polymarket/usePolymarketSettings';

type ProfileMoney = ReturnType<typeof usePolymarketSettings>['profileMoney'];
import { getPolymarketProfileSetupCopy, type PolymarketProfileAccountState } from '@/features/polymarket/portfolio/profile-state';
import { semantic, tokens } from '@/theme';
import { NO_DATA } from '@/lib/format';
import { polymarketTopFigures, signedUsd, usd } from './polymarket-top';
import { appIsStale, staleAgeText } from './app-stale';
import { AppUpdatingBanner } from './AppUpdatingBanner';

/** Mock BR.polymarket: the Polymarket brand outline and label colour. */
const POLY_BRAND = '#5B84FF';

const money = (value: number | null) => value === null ? NO_DATA : usd(value);
const pnl = (value: number | null) => value === null ? NO_DATA : signedUsd(value);

/** The preview uses the same SDK read as the tabs, even during a refresh. */
export function PolymarketAccountTop({
  account, state, suspended, pending, warning, trigger, onBreakdown,
  onConnect, onRetry, onDeposit, onWithdraw, profileMoney,
}: {
  profileMoney?: ProfileMoney;
  account: AccountOverview;
  state: PolymarketProfileAccountState;
  suspended: boolean;
  pending: boolean;
  warning: string | null;
  trigger: RefObject<View | null>;
  onBreakdown: () => void;
  onConnect: () => void;
  onRetry: () => void;
  onDeposit?: () => void;
  onWithdraw?: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const setup = getPolymarketProfileSetupCopy(state);
  const { availableCash, reservedCash, heldValue, heldPnl, total } = account;
  const narrow = width < 345 * fontScale;
  const cells = [
    { label: 'Available', value: availableCash, color: semantic.text.accent },
    { label: 'Reserved', value: reservedCash, color: semantic.text.dim },
    { label: 'Positions', value: heldValue, color: semantic.sentiment.positive },
  ];
  if (suspended) return <Text style={styles.copy}>Account paused. Return to the active Wallet to resume.</Text>;
  return (
    <View style={styles.overview}>
      {state !== 'ready' && (
        <View style={styles.root}>
          <Text accessibilityRole="header" style={styles.title}>{setup.title}</Text>
          <Text style={styles.copy}>{setup.description}</Text>
          {setup.action && <Pressable accessibilityRole="button" onPress={onConnect} style={styles.primary}>
            <Text style={styles.primaryLabel}>{setup.action}</Text>
          </Pressable>}
        </View>
      )}
      {(state === 'ready' || state === 'session_expired') && (
        <>
          {pending ? <Text accessibilityLiveRegion="polite" style={styles.copy}>
            {total === null ? 'Loading account…' : 'Refreshing account…'}
          </Text> : warning && state === 'ready' ? (
            <Pressable accessibilityRole="button" accessibilityLabel={warning + '. Retry'} style={styles.line} onPress={onRetry}>
              <Text style={[styles.copy, styles.grow]}>{warning}</Text>
              <Text style={styles.retryLabel}>Retry</Text>
            </Pressable>
          ) : null}
          <Pressable ref={trigger} accessibilityRole="button" accessibilityHint="Show account value breakdown"
            style={styles.overview} onPress={onBreakdown}>
            <View style={[styles.line, narrow && styles.stack]}>
              <View style={styles.root}>
                <Text style={styles.copy}>Account value in pUSD  ›</Text>
                <Text style={styles.total}>{profileMoney?.amount(total) ?? money(total)}</Text>
              </View>
              <View style={[styles.root, !narrow && styles.alignEnd]}>
                <Text style={styles.copy}>{account.partial ? 'Partial held P&L' : 'Held P&L'}</Text>
                <Text style={[styles.value, !heldPnl ? null : heldPnl < 0 ? styles.valueDown : styles.valueUp]}>
                  {profileMoney?.signed(heldPnl) ?? pnl(heldPnl)}
                </Text>
              </View>
            </View>
            {account.complete && total !== null && total > 0 && (
              <View style={styles.allocation}>
                {cells.map(cell => cell.value ? <View key={cell.label} style={{ flex: 100 * cell.value / total, backgroundColor: cell.color }} /> : null)}
              </View>
            )}
            <View style={[styles.line, narrow && styles.stack]}>
              {cells.map(cell => (
                <View key={cell.label} style={narrow ? styles.line : styles.root}>
                  <Text style={styles.copy}>{cell.label}</Text>
                  <Text style={styles.value}>{profileMoney?.amount(cell.value) ?? money(cell.value)}</Text>
                </View>
              ))}
            </View>
          </Pressable>
          <View style={styles.strip}>
            <Pressable accessibilityRole="button" disabled={!onDeposit} accessibilityState={{ disabled: !onDeposit }}
              onPress={onDeposit} style={[styles.primary, styles.grow, !onDeposit && styles.held]}>
              <Text style={styles.primaryLabel}>Deposit</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={!onWithdraw} accessibilityState={{ disabled: !onWithdraw }}
              onPress={onWithdraw} style={[styles.primary, styles.secondary, styles.grow, !onWithdraw && styles.held]}>
              <Text style={styles.title}>Withdraw</Text>
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

export function AccountBreakdown({
  account, visible, trigger, onDismiss, warning, profileMoney,
}: {
  profileMoney?: ProfileMoney;
  account: AccountOverview;
  visible: boolean;
  trigger: RefObject<View | null>;
  onDismiss: () => void;
  warning: string | null;
}) {
  const amount = profileMoney?.amount ?? money;
  const signed = profileMoney?.signed ?? pnl;
  return (
    <ActionTray title="Account value in pUSD" visible={visible} onDismiss={onDismiss} restoreFocusRef={trigger} scrollable>
      <View style={styles.breakdown}>
        {warning && <Text accessibilityLiveRegion="polite" style={styles.copy}>{warning}</Text>}
        {[
          ['Cash balance', amount(account.grossCash)],
          ['Available cash', amount(account.availableCash)],
          ['Reserved for buy orders', amount(account.reservedCash)],
          ['Estimated position value', amount(account.heldValue)],
          ['Ready to collect', money(account.readyToCollect)],
          ['Account value', amount(account.total)],
        ].map(([label, value]) => (
          <View key={label} style={styles.line}>
            <Text style={styles.copy}>{label}</Text>
            <Text style={styles.value}>{value}</Text>
          </View>
        ))}
        <Text style={styles.copy}>
          Cash includes buy reserves. Positions include shares listed for sale and winnings awaiting collection.
          Collect winnings before spending them. Sale proceeds depend on bids and fees.
        </Text>
        <Text style={styles.title}>Trading P&amp;L</Text>
        <View style={styles.line}>
          <Text style={styles.copy}>{account.partial ? 'Partial held P&L' : 'Held positions'}</Text>
          <Text style={styles.value}>{signed(account.heldPnl)}</Text>
        </View>
        {account.realizedPnl !== null && <View style={styles.line}>
          <Text style={styles.copy}>Realized on recent closed positions</Text>
          <Text style={styles.value}>{signed(account.realizedPnl)}</Text>
        </View>}
        <Text style={styles.copy}>
          Held P&amp;L covers unrealized changes on positions still in this account.
          Deposits and withdrawals are excluded. Closed position history may be incomplete.
        </Text>
      </View>
    </ActionTray>
  );
}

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
  onDeposit?: () => void;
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
  onDeposit?: () => void;
  onWithdraw: () => void;
}) {
  return (
    <View style={styles.strip}>
      <Pressable
        disabled={!onDeposit}
        accessibilityState={{ disabled: !onDeposit }}
        onPress={onDeposit}
        accessibilityRole="button"
        accessibilityLabel="Deposit"
        style={({ pressed }) => [styles.sbtn, styles.sbtnDeposit, !onDeposit && styles.held, pressed && styles.pressed]}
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
  overview: { gap: 16 },
  breakdown: { padding: 18, gap: 12 },
  copy: { fontSize: 14, lineHeight: 20, color: semantic.text.dim, flexShrink: 1 },
  title: { fontWeight: '700', color: semantic.text.primary, fontSize: 16 },
  total: { fontWeight: '700', fontSize: 28, fontVariant: ['tabular-nums'], color: semantic.text.primary },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 32 },
  grow: { flex: 1 },
  stack: { flexDirection: 'column', alignItems: 'stretch' },
  alignEnd: { alignItems: 'flex-end' },
  allocation: { flexDirection: 'row', height: 4, overflow: 'hidden', borderRadius: 2 },
  primary: { minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 10, backgroundColor: semantic.text.accent },
  primaryLabel: { fontSize: 16, fontWeight: '700', color: semantic.background.screen },
  secondary: { backgroundColor: semantic.background.surfaceRaised },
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
