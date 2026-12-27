/**
 * CashOutConfirmModal — the Polymarket cash-out sheet (issue #846, design
 * wallet.html "8. App views > Polymarket · Cash out sheet" at d39cd349).
 *
 * A bottom sheet over whatever is open: grab handle, "Cash out" title, the
 * position's question · outcome sub, four rows (Position, Sell at market,
 * Fee and slippage, You receive), the note, then swipe-to-confirm and Keep
 * position. The rows come from `cashOutSheetLines` (#846); the swipe is the
 * Wallet sheets' shared SwipeToConfirm (MeteoraManageSheet's pattern).
 *
 * The trade path is unchanged (#738): completing the swipe calls
 * `onConfirm(size, limitPrice)` → the hook's `placeBet` SELL FOK. Keep
 * position, the scrim and the system back just close — a close without a
 * completed swipe places no order. The percent slider is gone: the frame has
 * none and cash out sells the whole position; `canConfirm` plus the quote
 * gate (`cashOutSheetLines().swipeEnabled`) decide whether the swipe arms.
 */

import { useCallback } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cashOutSheetLines } from '@/features/polymarket/cash-out-sheet';
import { buildPositionSellQuote } from '@/features/polymarket/positionSellQuotes';
import { SwipeToConfirm } from '@/features/markets/action/SwipeToConfirm';
import type { PortfolioPosition } from '@/features/polymarket/polymarket.api';
import type { Orderbook } from '@/features/polymarket/polymarket.types';
import { semantic, tokens } from '@/theme';

interface CashOutConfirmModalProps {
  position: PortfolioPosition | null;
  visible: boolean;
  submitting?: boolean;
  orderbook?: Orderbook | null;
  quoteLoading?: boolean;
  quoteError?: string | null;
  onClose: () => void;
  onConfirm: (size: number, limitPrice: number) => void;
  /** Reloads the quote after an error (the app view's sell-quote refresh). */
  onRetryQuote?: () => void;
}

export function CashOutConfirmModal({
  position,
  visible,
  submitting = false,
  orderbook = null,
  quoteLoading = false,
  quoteError = null,
  onClose,
  onConfirm,
  onRetryQuote,
}: CashOutConfirmModalProps) {
  const insets = useSafeAreaInsets();

  // Full-position sell: the frame has no amount model. canConfirm keeps the
  // hook's trade gating semantics (executable quote, a limit price, size > 0).
  const quote = position
    ? buildPositionSellQuote(position, orderbook, position.size, quoteLoading, quoteError)
    : null;
  const lines = position ? cashOutSheetLines(position, quote) : null;
  const canConfirm =
    !!position && position.size > 0 && !!quote?.executable && quote.limitPrice !== null && !submitting;
  const swipeDisabled = !visible || !canConfirm || !lines?.swipeEnabled;
  // A queued accessibility activation belongs to the quote the user saw.
  // Remount on changes so that it cannot pick up a newer onComplete handler.
  const reviewKey = JSON.stringify([
    swipeDisabled, position?.proxyWallet, position?.conditionId, position?.asset,
    position?.outcomeIndex, position?.outcome, position?.title, position?.size,
    position?.avgPrice, position?.currentValue, quote?.requestedShares,
    quote?.filledShares, quote?.bestBid, quote?.limitPrice, quote?.estimatedProceeds,
  ]);

  const handleSwipeComplete = useCallback(() => {
    if (swipeDisabled || !position || quote?.limitPrice === null || quote?.limitPrice === undefined) return;
    onConfirm(position.size, quote.limitPrice);
  }, [onConfirm, position, quote, swipeDisabled]);

  const statusMessage = quoteLoading
    ? 'Refreshing live bid quote...'
    : lines?.quoteError
      ? null
      : quote && quote.unfilledShares > 0.01 && position
        ? `Only ${quote.filledShares.toFixed(2)} of ${position.size.toFixed(2)} shares can sell at current bids.`
        : null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close cash out confirmation"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        {lines && (
          <View
            style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 24) }]}
            accessibilityViewIsModal
          >
            <View style={styles.grab} pointerEvents="none">
              <View style={styles.grabBar} />
            </View>
            <Text accessibilityRole="header" style={styles.title}>
              {lines.title}
            </Text>
            <Text style={styles.sub}>{lines.sub}</Text>

            {/* Mock ".sheet .rr": label left, mono value right, hairline under all but the last. */}
            <SheetRow label="Position" value={lines.position} />
            <SheetRow label="Sell at market" value={lines.sellAtMarket} />
            <SheetRow label="Fee and slippage" value={lines.feeAndSlippage} />
            <SheetRow
              label="You receive"
              value={lines.youReceive}
              valueUp={lines.youReceiveUp}
              last
            />

            {statusMessage && <Text style={styles.statusText}>{statusMessage}</Text>}
            {lines.quoteError !== null && (
              <View style={styles.errorRow}>
                <Text style={styles.errorText}>{lines.quoteError}</Text>
                {onRetryQuote && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Retry cash out quote"
                    hitSlop={8}
                    onPress={onRetryQuote}
                  >
                    <Text style={styles.retryText}>{'Retry →'}</Text>
                  </Pressable>
                )}
              </View>
            )}

            <Text style={styles.note}>{lines.note}</Text>

            <Text style={styles.swipeCaption}>{lines.swipeCaption}</Text>
            <SwipeToConfirm
              key={reviewKey}
              testID="cash-out-swipe"
              label={lines.swipeStrong}
              accent="pos"
              disabled={swipeDisabled}
              onComplete={handleSwipeComplete}
            />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Keep position"
              accessibilityState={{ disabled: submitting }}
              style={styles.keepButton}
              onPress={onClose}
              disabled={submitting}
            >
              <Text style={styles.keepText}>{'Keep position'}</Text>
            </Pressable>
          </View>
        )}
      </View>
    </Modal>
  );
}

function SheetRow({
  label,
  value,
  valueUp = false,
  last = false,
}: {
  label: string;
  value: string;
  valueUp?: boolean;
  last?: boolean;
}) {
  return (
    <View style={[styles.row, !last && styles.rowUnderline]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, valueUp && styles.rowValueUp]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // Mock ".scrim" + ".sheet": bottom sheet over a dark scrim, top radius 12.
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    justifyContent: 'flex-end',
  },
  sheet: {
    width: '100%',
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    borderTopWidth: 1,
    borderColor: semantic.border.muted,
    backgroundColor: tokens.colors.ground,
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  // Mock ".grab": centred 36×4 handle.
  grab: {
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grabBar: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: semantic.border.muted,
  },
  // Mock ".sheet h3": 18/600, then ".sub": dim 14 above the rows.
  title: {
    fontSize: 18,
    fontWeight: '600',
    color: semantic.text.primary,
  },
  sub: {
    marginTop: 2,
    marginBottom: 12,
    fontSize: 14,
    lineHeight: 19,
    color: semantic.text.dim,
  },
  row: {
    minHeight: 36,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  rowUnderline: {
    borderBottomWidth: 1,
    borderBottomColor: semantic.border.muted,
  },
  rowLabel: {
    flexShrink: 1,
    fontSize: 13,
    color: semantic.text.dim,
  },
  rowValue: {
    fontFamily: 'monospace',
    fontSize: 12.5,
    fontWeight: '500',
    color: semantic.text.primary,
    fontVariant: ['tabular-nums'],
  },
  // Mock ".rr b.up": the up colour on the You receive amount.
  rowValueUp: {
    color: tokens.colors.viridian,
  },
  statusText: {
    marginTop: 8,
    fontSize: 11.5,
    lineHeight: 16,
    color: semantic.text.dim,
  },
  errorRow: {
    marginTop: 8,
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
  },
  errorText: {
    fontSize: 12,
    textAlign: 'center',
    color: semantic.sentiment.negative,
  },
  retryText: {
    fontSize: 12,
    fontWeight: '600',
    color: tokens.colors.primaryDim,
  },
  // Mock ".note": 11.5 dim.
  note: {
    marginTop: 10,
    fontSize: 11.5,
    lineHeight: 16,
    color: semantic.text.dim,
  },
  // MeteoraManageSheet's caption: mono 10.5 dim caps ahead of the swipe.
  swipeCaption: {
    marginTop: 12,
    marginBottom: 4,
    fontFamily: 'monospace',
    fontSize: 10.5,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: semantic.text.dim,
  },
  // Mock ".sheet .keep": full-width quiet 40px text button.
  keepButton: {
    width: '100%',
    height: 40,
    marginTop: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keepText: {
    fontSize: 14,
    fontWeight: '600',
    color: semantic.text.dim,
  },
});
