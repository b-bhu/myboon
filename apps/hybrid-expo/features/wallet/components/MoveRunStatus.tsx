import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { formatTook } from '@/features/swap/swap.display';
import { formatUsd, formatTokenNumber } from '@/features/swap/swap.format';
import { swapTheme as color } from '@/features/swap/swap.theme';
import { truncateAddress } from './ChainRow';
import { useCopyAddress } from './useCopyAddress';
import { moneyLocation, needsNewPhoenixHold } from '../move/move-plan';
import { moveRunErrorLine, NOTHING_TO_CHECK } from '../move/move-run-store';
import type { useMoveRun } from '../move/useMoveRun';
import { currency } from './MoveFields';

/** The off slider: the grey ⊘ tile with the reason pair (mock .swipe.off:
 * the same 54-tall track dimmed, thumb on the card colour, dim slash). */
export function MoveSliderOff({
  small,
  strong,
  copyAddress,
}: {
  small: string;
  strong: string;
  copyAddress?: string;
}) {
  const { copiedKey, handleCopy } = useCopyAddress();
  const copied = copiedKey === 'move-fee';
  return (
    <View
      accessible={copyAddress === undefined}
      accessibilityLabel={[small, strong].join(' ')}
      accessibilityState={{ disabled: true }}
      style={styles.offSlider}
    >
      <View style={styles.offThumb}>
        <MaterialIcons name="block" size={22} color={color.dim} />
      </View>
      <View style={styles.offCopy}>
        {copyAddress !== undefined ? (
          // No SOL for fees: the user's next step is to send SOL here, so the
          // small line is the wallet's address with a copy button.
          <Pressable
            onPress={() => void handleCopy('move-fee', copyAddress)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Copy your Solana wallet address"
            style={styles.offAddress}
          >
            <Text numberOfLines={1} style={styles.offSmall}>
              {truncateAddress(copyAddress)}
            </Text>
            <MaterialIcons
              name={copied ? 'check' : 'content-copy'}
              size={11}
              color={copied ? color.gold : color.dim}
            />
          </Pressable>
        ) : small !== '' ? (
          <Text numberOfLines={1} style={styles.offSmall}>
            {small}
          </Text>
        ) : null}
        {strong !== '' ? (
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={styles.offStrong}>
            {strong}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** The run slider (mock group 3 "In progress", "Done (receipt)", "Failed";
 * "Checking" — the pending tile with its own tap): the same 54-tall track, 46
 * thumb and copy shapes as Swap's status slider. The spinner tile is the
 * step in flight, the check tile says what was received, and the retry tile
 * carries the failed (or stopped) step; a tappable row is the checking tap
 * or the retry. */
export function MoveRunSlider({
  kind,
  small,
  strong,
  onPress,
}: {
  kind: 'pending' | 'done' | 'failed';
  small: string;
  strong: string;
  onPress?: () => void;
}) {
  const thumb =
    kind === 'pending' ? (
      <View style={[styles.runThumb, styles.runThumbBusy]}>
        <ActivityIndicator size="small" color={color.gold} />
      </View>
    ) : kind === 'done' ? (
      <View style={[styles.runThumb, styles.runThumbDone]}>
        <MaterialIcons name="check" size={21} color={color.navy} />
      </View>
    ) : (
      <View style={[styles.runThumb, styles.runThumbFailed]}>
        <MaterialIcons name="refresh" size={20} color={color.error} />
      </View>
    );
  const copy = (
    <View style={styles.runCopy}>
      <Text style={styles.runSmall}>
        {small}
      </Text>
      <Text
        style={[styles.runStrong, kind === 'failed' && styles.runStrongError]}
      >
        {strong}
      </Text>
    </View>
  );
  return (
    <Pressable
      disabled={onPress == null}
      onPress={onPress}
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${small} ${strong}`}
      accessibilityHint={kind === 'pending' && onPress ? 'Checks status without resubmitting' : undefined}
      accessibilityState={
        kind === 'pending' ? { busy: true, disabled: onPress == null } : { disabled: onPress == null }
      }
      style={[
        styles.runSlider,
        kind === 'failed' && styles.runSliderFailed,
        kind === 'done' && styles.runSliderDone,
      ]}
    >
      {copy}
      {thumb}
    </Pressable>
  );
}

function MoveRunDismiss({ mover }: { mover: ReturnType<typeof useMoveRun> }) {
  if (mover.dismissal === 'pending') {
    return <Text accessibilityLiveRegion="polite" style={styles.runErrorLine}>Dismissing…</Text>;
  }
  return (
    <>
      {mover.dismissal === 'failed' && (
        <Text accessibilityLiveRegion="polite" style={styles.runErrorLine}>
          Could not dismiss this move. Check device storage and try Dismiss again.
        </Text>
      )}
      <Pressable
        hitSlop={6}
        onPress={mover.dismiss}
        accessibilityRole="button"
        accessibilityLabel="Dismiss this move"
        style={styles.runDismiss}
      >
        <Text style={styles.runDismissText}>Dismiss</Text>
      </Pressable>
    </>
  );
}

export function MoveRunStatus({ mover, hidden }: { mover: ReturnType<typeof useMoveRun>; hidden: boolean }) {
  const { run } = mover;
  if (!run) return null;
  const money = moneyLocation(run);
  const sentUnit = currency(run.from);
  const retry = mover.dismissal === 'pending' ? undefined : mover.retry;
  const failure = run.failedAt != null || run.cancelledAt != null ? moveRunErrorLine(run) : '';
  let sliderBody: ReactNode;
  const total = Math.max(1, run.steps.length);
  if (mover.phase === 'done') {
    const fees = mover.feesUsd != null ? formatUsd(mover.feesUsd) : null;
    sliderBody = (
      <MoveRunSlider
        kind="done"
        small={`Done${fees ? ` · ${fees} fees` : ''} · took ${formatTook(mover.ranMs)}`}
        strong={`+${formatTokenNumber(money.amountUi)} ${money.symbol} in ${money.where}`}
      />
    );
  } else if (run.needsOutputReview) {
    sliderBody = (
      <MoveRunSlider
        kind="done"
        small={`Step ${run.completed} of ${total} confirmed, move paused`}
        strong="Review your wallet balance"
      />
    );
  } else if (run.unknownAt != null) {
    sliderBody = (
      <MoveRunSlider
        kind="pending"
        small={!run.polymarket ? `Step ${run.unknownAt + 1} of ${total} · checking`
          : run.polymarket.phase === 'accepted' ? 'Source accepted'
          : run.polymarket.phase === 'bridging' ? 'Waiting for destination balance' : 'Awaiting confirmation'}
        strong="Tap to check again"
        onPress={retry}
      />
    );
  } else if (run.polymarket?.sourceDebitRisk) {
    sliderBody = <MoveSliderOff small="Bridge failed" strong="Check the source wallet" />;
  } else if (run.polymarket && (run.failedAt != null || run.cancelledAt != null)) {
    sliderBody = <MoveSliderOff small={run.failedAt != null ? 'Transfer failed' : 'Transfer canceled'}
      strong="Dismiss to review a new move" />;
  } else if (needsNewPhoenixHold(run) && (run.failedAt != null || run.cancelledAt != null)) {
    sliderBody = (
      <MoveSliderOff
        small="Dismiss and confirm a new withdrawal"
        strong="Phoenix balance must be checked again"
      />
    );
  } else if (run.failedAt != null || run.cancelledAt != null) {
    const index = run.failedAt ?? run.cancelledAt ?? 0;
    sliderBody = (
      <MoveRunSlider
        kind="failed"
        small={`Step ${index + 1} of ${total} ${run.failedAt != null ? 'failed' : 'stopped'}`}
        strong={`Tap to retry step ${index + 1}`}
        onPress={retry}
      />
    );
  } else {
    const index = Math.min(run.runningStep ?? run.completed, total - 1);
    sliderBody = (
      <MoveRunSlider
        kind="pending"
        small={`Step ${index + 1} of ${total}`}
        strong={mover.phase === 'confirming' ? 'Confirming' : run.steps[index].name}
      />
    );
  }

  return (
    <View style={{ gap: 12 }} testID="move-run">
      <Text style={styles.runReceiptValue}>{run.steps.map((step) => step.name).join(' → ')}</Text>
      {run.polymarket && !hidden && (
        <Text selectable style={styles.runReceiptValue}>Destination {run.polymarket.destination}{'\n'}Reference {run.id}</Text>
      )}
      {run.polymarket?.truncated && run.unknownAt != null && (
        <Text style={styles.runReceiptValue}>Only recent transfers are visible. Check again before moving more.</Text>
      )}
      {mover.phase === 'done' ? (
        // The chips become a one-line receipt (mock "Done (receipt)").
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          accessibilityLabel={`Receipt: sent ${formatTokenNumber(run.amountUi)} ${sentUnit} · got ${formatTokenNumber(money.amountUi)} ${money.symbol}`}
          style={styles.runReceipt}
        >
          {'Receipt: sent '}
          <Text style={styles.runReceiptValue}>{`${formatTokenNumber(run.amountUi)} ${sentUnit}`}</Text>
          {' · got '}
          <Text style={styles.runReceiptValue}>{`${formatTokenNumber(money.amountUi)} ${money.symbol}`}</Text>
        </Text>
      ) : run.polymarket?.sourceDebitRisk ? (
        <Text accessibilityRole="alert" style={styles.runErrorLine}>
          Your source wallet may still be debited. No refund has been verified. Do not send again.
        </Text>
      ) : run.needsOutputReview ? (
        <View style={styles.runMoney}>
          <Text style={styles.runErrorLine}>
            {run.polymarket?.phase === 'credited'
              ? 'USDC arrived in your Solana wallet. Review any onward move separately.'
              : run.polymarket?.phase === 'failed' && run.failedMessage
                ? run.failedMessage
                : 'Could not verify the amount received. Check ' + money.where + ' before moving again.'}
          </Text>
        </View>
      ) : run.unknownAt == null && (run.failedAt != null || run.cancelledAt != null) ? (
        // The money line from the run record, and above the slider the
        // stopped line or the step's plain error message — with the Dismiss
        // text button at its right end (#1060).
        <View style={styles.runMoney}>
          <Text style={styles.runMoneyLine}>
            {'Your '}
            <Text
              style={styles.runReceiptValue}
            >{`${formatTokenNumber(money.amountUi)} ${money.symbol}`}</Text>
            {' is in '}
            <Text style={styles.runReceiptValue}>{money.where}</Text>
          </Text>
          <Text style={styles.runErrorLine}>
            {hidden && /\d/.test(failure) ? 'Move paused. Check the affected balance.' : failure}
          </Text>
        </View>
      ) : run.unknownAt != null && run.nothingToCheck === true ? (
        // The nothing-to-check checking state (#1060): the check tap found
        // no key any check could use, so the balances are the only answer.
        // The line replaces the chips; Dismiss clears the dead run and a
        // new move can start.
        <View style={styles.runMoney}>
          <Text style={styles.runErrorLine}>
            {NOTHING_TO_CHECK}
          </Text>
        </View>
      ) : null}
      {run.unknownAt != null && mover.error && (
        <Text accessibilityLiveRegion="polite" style={styles.runErrorLine}>{mover.error}</Text>
      )}
      {(mover.dismissal || run.needsOutputReview || run.nothingToCheck ||
        (run.unknownAt == null && (run.failedAt != null || run.cancelledAt != null))) && (
        <MoveRunDismiss mover={mover} />
      )}
      {sliderBody}
    </View>
  );
}

const styles = StyleSheet.create({
  runSlider: {
    minHeight: 54,
    borderWidth: 1,
    borderColor: color.border,
    borderRadius: 12,
    backgroundColor: color.card,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 4,
    gap: 8,
  },
  runSliderFailed: { borderColor: color.error },
  runSliderDone: { borderColor: color.positive },
  runCopy: { flex: 1, alignItems: 'flex-start', gap: 3, paddingHorizontal: 8 },
  runSmall: {
    color: color.dim,
    fontSize: 10.5,
    fontWeight: '500',
    fontFamily: 'monospace',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  runStrong: { fontSize: 14, fontWeight: '600', color: color.text },
  runStrongError: { color: color.error },
  runThumb: { width: 46, height: 46, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  runThumbBusy: { backgroundColor: color.card, borderWidth: 1.5, borderColor: color.gold },
  runThumbDone: { backgroundColor: color.positive },
  runThumbFailed: { backgroundColor: color.card, borderWidth: 1.5, borderColor: color.error },
  // The receipt line (mock .rcpt in place of the chips; Swap's receipt row).
  runReceipt: {
    color: color.dim,
    fontSize: 11,
    fontFamily: 'monospace',
    marginTop: 8,
    minHeight: 26,
    lineHeight: 26,
    textAlign: 'center',
  },
  runReceiptValue: { color: color.text, fontWeight: '500' },
  runMoney: { gap: 2, marginTop: 8 },
  runMoneyLine: {
    color: color.dim,
    fontSize: 11,
    fontFamily: 'monospace',
    minHeight: 13,
    lineHeight: 13,
    textAlign: 'center',
  },
  runErrorLine: { color: color.dim, fontSize: 10.5, fontFamily: 'monospace', textAlign: 'center' },
  runDismiss: { minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  runDismissText: {
    color: color.dim,
    fontSize: 10.5,
    fontFamily: 'monospace',
    textDecorationLine: 'underline',
  },
  // The off slider (mock .swipe.off): the same 54-tall track dimmed, with the
  // slashed thumb on the card colour and the reason pair.
  offSlider: {
    height: 54,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.card,
    opacity: 0.55,
    overflow: 'hidden',
  },
  offThumb: {
    position: 'absolute',
    top: 4,
    left: 4,
    width: 46,
    height: 46,
    borderRadius: 10,
    backgroundColor: color.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offCopy: {
    ...StyleSheet.absoluteFillObject,
    paddingLeft: 62,
    paddingRight: 12,
    justifyContent: 'center',
    gap: 3,
  },
  offSmall: {
    color: color.dim,
    fontSize: 10.5,
    fontWeight: '500',
    fontFamily: 'monospace',
    letterSpacing: 0.6,
  },
  offAddress: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  offStrong: { color: color.dim, fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
});
