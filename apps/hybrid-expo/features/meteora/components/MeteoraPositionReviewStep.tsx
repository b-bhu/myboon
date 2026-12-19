/**
 * The Create position sheet's Review step (#1162). The sheet's content swaps
 * to this view — no Modal: the review state of the pool screen drives it, and
 * Back returns to the form while the sheet keeps its scrim and drag-down
 * close (MarketScreen's own sheet). Look: the mock frame
 * `Create position > review before signing` — a back arrow left of the
 * "Review" title, one line per fact (36 px rows, mono values, hairline
 * between rows), the "#1149" Set aside total, then the app's SwipeToConfirm.
 *
 * Behavior contract (#1162): the blocker message and each preview warning
 * render as neutral strips under the title, above the rows ("Action required"
 * for the blocker and a blocking warning, "Check before signing" otherwise);
 * a blocking warning or a blocker message disables the swipe, as do a missing
 * preview and `confirmDisabled`; the rows come from reviewRows(...) so the
 * old inverted reordering and the two buttons are gone.
 */

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { MeteoraPoolDetail, MeteoraStrategy } from '@myboon/shared/meteora';
import type { ReactNode } from 'react';
import { formatWalletAtomicAmount } from '../meteora.wallet-balances';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { SwipeToConfirm } from '@/features/markets/action/SwipeToConfirm';
import { NO_DATA } from '@/lib/format';
import type {
  MeteoraPhaseTwoPreview,
  MeteoraPreviewCost,
} from '@/features/meteora/meteora.form';
import {
  HEADER_ROW_KEYS,
  SET_ASIDE_ROW_KEY,
  meteoraReviewCostList,
  reviewRows,
  type MeteoraReviewRow,
} from '@/features/meteora/meteora.review-rows';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';

export interface MeteoraPositionReviewStepProps {
  pool: MeteoraPoolDetail | null;
  /** The exact preview snapshot the parent intends to execute. */
  preview: MeteoraPhaseTwoPreview | null;
  strategy: MeteoraStrategy;
  amountX: string;
  amountY: string;
  addMode: boolean;
  /** False exactly when the shown preview is the one that will run. */
  confirmDisabled: boolean;
  blockerMessage?: string | null;
  costs?: readonly MeteoraPreviewCost[];
  /** The #1149 banner's "Total native required" (A), as displayed. */
  setAside?: string | null;
  /** The #1149 banner's refundable sum (B); empty or zero hides the sub. */
  comesBack?: string | null;
  /** getMeteoraPreviewCta's busy label while the action runs, else null. */
  busyLabel?: string | null;
  inline?: boolean;
  consentKey?: string;
  pendingLabel?: string;
  fallbackPrice?: string | null;
  onBack: () => void;
  onConfirm: () => void;
}

const SWIPE_LABEL = 'Swipe to confirm';
const PREVIEW_UNAVAILABLE = 'Preview unavailable. Go back and review again.';
const COST_UNAVAILABLE = 'Cost estimate unavailable';

function NeutralStrip({ title, message }: { title: string; message: string }) {
  return (
    <View style={styles.strip}>
      <Text style={styles.stripTitle} selectable>{title}</Text>
      <Text style={styles.stripMessage} selectable>{message}</Text>
    </View>
  );
}

function FactRow({ row, bordered }: { row: MeteoraReviewRow; bordered: boolean }) {
  return (
    <View style={[styles.factRow, bordered && styles.factRowBordered]}>
      <Text style={[styles.factLabel, row.key === SET_ASIDE_ROW_KEY && styles.factLabelBold]}>
        {row.label}
      </Text>
      <View style={styles.factValue}>
        <Text style={[styles.factValueText, row.key === SET_ASIDE_ROW_KEY && styles.factValueBold]} selectable>
          {row.value}
        </Text>
        {row.sub ? <Text style={styles.factSub}>{row.sub}</Text> : null}
      </View>
    </View>
  );
}

export function MeteoraDepositCosts({ preview, comesBack }: Pick<MeteoraPositionReviewStepProps, 'preview' | 'comesBack'>) {
  const estimate = preview?.reviewedCosts;
  const setup = estimate && BigInt(estimate.binArrayRentLamports) + BigInt(estimate.bitmapExtensionRentLamports);
  const network = estimate?.maximumNetworkFeeLamports;
  const accountRent = estimate?.tokenAccountRentLamports;
  return (
    <View style={styles.summary}>
      <View style={styles.summaryLine}>
        <View>
          <Text style={styles.summaryText}>Max network fee</Text>
          <Text style={styles.summaryValue}>{network != null ? `${formatWalletAtomicAmount(network, 9)} SOL` : NO_DATA}</Text>
        </View>
        <View style={styles.rentColumn}>
          <Text style={styles.summaryText}>Est. rent back at close</Text>
          <Text style={styles.summaryValue}>{comesBack != null ? `${comesBack} SOL` : NO_DATA}</Text>
        </View>
      </View>
      {accountRent != null && BigInt(accountRent) > 0n && (
        <Text style={styles.summaryText}>Token account rent · up to {formatWalletAtomicAmount(accountRent, 9)} SOL, separate from closing</Text>
      )}
      {setup !== undefined && setup > 0n && (
        <Text style={styles.summaryText}>Nonrefundable setup · {formatWalletAtomicAmount(setup.toString(), 9)} SOL</Text>
      )}
      {preview && preview.transactionCount > 1 && (
        <Text style={styles.summaryText}>{preview.transactionCount} transactions to approve</Text>
      )}
    </View>
  );
}

export function MeteoraPositionReviewStep({
  pool,
  preview,
  strategy,
  amountX,
  amountY,
  addMode,
  confirmDisabled,
  blockerMessage,
  costs,
  setAside,
  comesBack,
  busyLabel,
  inline = false, consentKey, pendingLabel, fallbackPrice,
  onBack,
  onConfirm,
}: MeteoraPositionReviewStepProps) {
  const warnings = preview?.warnings ?? [];
  const blockingWarning = warnings.some((warning) => warning.blocking);
  const estimate = inline ? preview?.reviewedCosts : undefined;
  const compact = inline && !!pool && !!preview;
  const complete = estimate?.complete && estimate.maximumNetworkFeeLamports != null &&
    estimate.tokenAccountRentLamports != null && comesBack != null;
  const swipeDisabled = confirmDisabled || !preview || !!blockerMessage || blockingWarning || (inline && (!compact || !complete));
  const swipeLabel = busyLabel ?? (inline ? pendingLabel ?? 'Swipe to open' : SWIPE_LABEL);

  const rows = preview && !inline
    ? reviewRows({ pool, preview, strategy, amountX, amountY, addMode, costs, setAside, comesBack })
    : [];
  const headerRows = rows.filter((row) => HEADER_ROW_KEYS.has(row.key));
  const costRows = rows.filter((row) => !HEADER_ROW_KEYS.has(row.key) && row.key !== SET_ASIDE_ROW_KEY);
  const setAsideRow = rows.find((row) => row.key === SET_ASIDE_ROW_KEY) ?? null;
  const costsUnavailable = preview !== null && meteoraReviewCostList(costs, preview).length === 0;

  const price = Number(preview?.currentPrice ?? fallbackPrice);
  const total = Number(amountX || '0') * price + Number(amountY || '0');
  const usd = pool?.tokenY.address === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const value = inline && pool && Number.isFinite(total) && total > 0 && price > 0
    ? usd ? total < 0.01 ? '<$0.01' : '$' + total.toFixed(2)
      : `≈ ${total.toLocaleString('en-US', { maximumSignificantDigits: 5 })} ${pool.tokenY.symbol}`
    : undefined;
  const body: { key: string; bordered: boolean; node: ReactNode }[] = [];
  if (preview && !inline) {
    for (const row of headerRows) body.push({ key: row.key, bordered: true, node: <FactRow row={row} bordered /> });
    if (costsUnavailable) {
      body.push({ key: 'costs-unavailable', bordered: false, node: <Text style={styles.unavailable}>{COST_UNAVAILABLE}</Text> });
    } else {
      for (const row of costRows) {
        body.push({ key: row.key, bordered: true, node: <FactRow row={row} bordered /> });
      }
    }
    if (setAsideRow) {
      body.push({ key: setAsideRow.key, bordered: false, node: <FactRow row={setAsideRow} bordered={false} /> });
    }
  } else if (!inline) {
    // No preview: the rows read as the app's one no-data glyph and the
    // review must not be signed.
    for (const label of ['You put in', 'Range', 'Shape']) {
      body.push({
        key: label,
        bordered: label !== 'Shape',
        node: <FactRow row={{ key: label, label, value: NO_DATA }} bordered={label !== 'Shape'} />,
      });
    }
    body.push({ key: 'preview-unavailable', bordered: false, node: <Text style={styles.unavailable}>{PREVIEW_UNAVAILABLE}</Text> });
  }

  return (
    <View testID={inline ? 'meteora-inline-deposit' : 'meteora-review-step'}>
      {!inline && <View style={styles.header}>
        <Pressable
          onPress={onBack}
          style={styles.backButton}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Back to the form"
        >
          <MaterialIcons name="chevron-left" size={22} color={METEORA_COLORS.text} />
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">Review</Text>
      </View>}

      {blockerMessage || warnings.length ? (
        <View style={styles.strips}>
          {blockerMessage ? <NeutralStrip title="Action required" message={blockerMessage} /> : null}
          {warnings.map((warning) => (
            <NeutralStrip
              key={`${warning.code}-${warning.message}`}
              title={warning.blocking ? 'Action required' : 'Check before signing'}
              message={warning.message}
            />
          ))}
        </View>
      ) : null}

      {inline ? (
        <MeteoraDepositCosts preview={preview} comesBack={comesBack} />
      ) : <View style={styles.facts}>
        {body.map((item) => (
          <View key={item.key}>{item.node}</View>
        ))}
      </View>}

      <SwipeToConfirm
        label={swipeLabel}
        consentKey={consentKey}
        value={value}
        accent="accent"
        disabled={swipeDisabled}
        onComplete={onConfirm}
        testID="meteora-review-swipe"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // The frame's back arrow row: 32 tall, the arrow slightly left of the copy.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 32,
    paddingTop: 4,
  },
  backButton: {
    width: 40,
    height: 40,
    marginLeft: -10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
  },
  // The sheet's h3: 18 / 600.
  title: {
    color: METEORA_COLORS.text,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '600',
  },
  // Neutral strips under the title: bold title line, dim message line.
  strips: { gap: 8 },
  strip: {
    gap: 1,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    backgroundColor: METEORA_COLORS.surfaceLift,
  },
  stripTitle: {
    color: METEORA_COLORS.text,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
  },
  stripMessage: {
    color: METEORA_COLORS.textDim,
    fontSize: 13,
    lineHeight: 18,
  },
  summary: { gap: 4, paddingVertical: 8 },
  summaryLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', columnGap: 8 },
  summaryText: { color: METEORA_COLORS.textDim, fontSize: 12, lineHeight: 17 },
  summaryValue: { color: METEORA_COLORS.text, fontWeight: '600', fontSize: 13, fontVariant: ['tabular-nums'] },
  rentColumn: { alignItems: 'flex-end' },
  facts: { marginTop: 4 },
  factRow: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  factRowBordered: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: METEORA_COLORS.border,
  },
  factLabel: {
    color: METEORA_COLORS.textDim,
    fontSize: 14,
    lineHeight: 19,
  },
  factLabelBold: { fontWeight: '700' },
  factValue: {
    flexShrink: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  factValueText: {
    color: METEORA_COLORS.text,
    fontFamily: 'monospace',
    fontSize: 14,
    textAlign: 'right',
  },
  factValueBold: { fontWeight: '700' },
  factSub: {
    color: METEORA_COLORS.textDim,
    fontFamily: 'monospace',
    fontSize: 11,
  },
  unavailable: {
    color: METEORA_COLORS.textDim,
    fontSize: 13,
    lineHeight: 18,
  },
});
