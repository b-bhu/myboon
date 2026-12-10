/**
 * Wallet app view — Meteora Manage sheet (#903, #904; redesigned in #1158 per
 * meteora.mock.html commit 6f2fb95c, frames "Manage > claim", "Manage >
 * remove", "Manage > claim and close").
 *
 * The shell keeps the title "Manage"; the mono range ("MIN–MAX") and the
 * In range / Out of range tag sit at the line's right (the pool name and the
 * bins subline are gone — the list behind the sheet shows them). One row of
 * three equal options (Claim fees #903; Remove, with its 25 / 50 / 75 / Max
 * preset row shown only for Remove, and Claim and close #904), one dim
 * dollar line and one confirm slider. The frames' two token cells ("You get
 * SOL" / "You get USDC") and the "Deposit back" line are not in this unit
 * (#1154 spike; follow-up later). The pool and the prepare context come from
 * #917 (`useMeteoraPool`, `buildMeteoraPrepareContext`); the actions are the
 * existing `meteoraPositionActionsAdapter`. Claim fees is selected on open;
 * choosing Remove starts at 50%. The swipe label names the action and the
 * "Swipe to confirm" caption is gone.
 *
 * The sheet is mounted only while a position is being managed, so the pool
 * loads on open and closing without a swipe calls no adapter action.
 *
 * Only a confirmed action closes the sheet (#1007): `manageOutcome` maps the
 * adapter result, so a cancelled approval or a thrown error keeps the sheet
 * open with "Retry →", and the syncing, partial and submitted states reload
 * the lists but lock the slider until the user closes the sheet.
 */

import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { meteoraPositionActionsAdapter } from '@/features/meteora/meteora.position-actions';
import { meteoraPoolRangePriceLabel } from '@/features/meteora/meteora.pool-positions';
import { SwipeToConfirm } from '@/features/markets/action/SwipeToConfirm';
import { WalletSecondarySheet } from '@/features/wallet/WalletSecondarySheet';
import { useWallet } from '@/hooks/useWallet';
import { semantic, tokens } from '@/theme';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import type { MeteoraExecuteResult } from '@/features/meteora/meteora.form';
import {
  buildMeteoraPrepareContext,
  manageDollarLine,
  manageOutcome,
  manageSwipeLabel,
  toMeteoraPositionSummary,
  type ManageOption,
} from './meteora-manage';
import { useMeteoraPool } from './useMeteoraPool';

/** Remove presets in percent; 100 is the "Max" button. */
const REMOVE_PRESETS = [25, 50, 75, 100] as const;

/** The option row's buttons: copy and display order (#1158). */
const OPTIONS: readonly { id: ManageOption; label: string }[] = [
  { id: 'claim', label: 'Claim fees' },
  { id: 'remove', label: 'Remove' },
  { id: 'close', label: 'Claim and close' },
];

// Design --sel/--selBg: the one blue selection — the app's primary token hue
// at its 0.18 tint (market-chart.menuSelected, semantic.topCardOverlay hue),
// with the ink text; no new colour (#1158).
const SELECTION_BG = 'rgba(17, 138, 178, 0.18)';

export function MeteoraManageSheet({
  position,
  valueUsd,
  onClose,
  onChanged,
}: {
  /** The position being managed (the tapped card). */
  position: WalletMeteoraPosition;
  /** The card value: the owning pool's `valueUsd` (#902); null when unknown. */
  valueUsd: number | null;
  onClose: () => void;
  /** Called after a successful action so the positions reload. */
  onChanged: () => void;
}) {
  const wallet = useWallet();
  const { pool, freshness, error: poolError, retry: retryPool } = useMeteoraPool(position.poolAddress);
  const [option, setOption] = useState<ManageOption>('claim');
  const [preset, setPreset] = useState<number>(50);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // The non-success result note (#1007): Retry is offered only for a
  // cancelled approval; the syncing, partial and submitted states keep the
  // slider locked because the position may have changed on chain.
  const [actionNote, setActionNote] = useState<{ message: string; retry: boolean } | null>(null);
  const [locked, setLocked] = useState(false);

  const dollarLine = manageDollarLine(option, {
    feesUsd: position.poolUnclaimedFeesUsd,
    valueUsd,
    preset,
  });

  // "Retry →" clears the note (a thrown error or a cancelled approval) and
  // re-arms the slider; every action needs a fresh swipe on the option and
  // preset chosen at that time. The syncing, partial and submitted outcomes
  // get no Retry: the slider stays locked, so the position cannot be swiped
  // a second time after it may have changed on chain (#1007).
  const run = useCallback(async () => {
    if (!pool || !freshness || running) return;
    setRunning(true);
    setActionError(null);
    setActionNote(null);
    setLocked(false);
    setProgress(null);
    const onProgress = (update: { message: string }) => setProgress(update.message);
    try {
      const context = buildMeteoraPrepareContext(pool, freshness, wallet);
      const summary = toMeteoraPositionSummary(position);
      let result: MeteoraExecuteResult;
      if (option === 'claim') {
        const preview = await meteoraPositionActionsAdapter.prepareClaim(context, summary);
        result = await meteoraPositionActionsAdapter.executeClaim(context, preview, onProgress);
      } else {
        const claimAndClose = option === 'close';
        const preview = await meteoraPositionActionsAdapter.prepareRemove(
          context,
          summary,
          claimAndClose ? 10_000 : preset * 100,
          claimAndClose,
        );
        result = await meteoraPositionActionsAdapter.executeRemove(context, preview, onProgress);
      }
      const outcome = manageOutcome(result);
      setRunning(false);
      if (outcome.reload) onChanged();
      if (outcome.close) {
        onClose();
      } else {
        setProgress(null);
        setLocked(outcome.lock);
        if (outcome.message !== null) {
          setActionNote({ message: outcome.message, retry: result.state === 'cancelled' });
        }
      }
    } catch (error) {
      setRunning(false);
      setProgress(null);
      setActionError(error instanceof Error ? error.message : 'The action failed.');
    }
  }, [pool, freshness, running, wallet, position, option, preset, onChanged, onClose]);

  const choose = (next: ManageOption) => {
    if (!running) setOption(next);
  };

  // Mock "head": the mono "MIN–MAX" range (meteoraPoolRangePriceLabel, en
  // dash) and the range tag at the title's right; either is omitted when the
  // position gives no price or no in-range flag (#1158).
  const rangeLabel =
    position.minPrice === null || position.maxPrice === null
      ? null
      : `${meteoraPoolRangePriceLabel(String(position.minPrice))}–${meteoraPoolRangePriceLabel(String(position.maxPrice))}`;
  const rangeTag = position.outOfRange === null ? null : position.outOfRange ? 'Out of range' : 'In range';

  return (
    <WalletSecondarySheet visible title="Manage" onClose={onClose} busy={running}>
      {rangeLabel === null && rangeTag === null ? null : (
        <View style={styles.head}>
          {rangeLabel === null ? null : <Text style={styles.headRange}>{rangeLabel}</Text>}
          {rangeTag === null ? null : (
            <Text style={[styles.headTag, position.outOfRange ? styles.headTagBad : styles.headTagOk]}>
              {rangeTag}
            </Text>
          )}
        </View>
      )}

      {pool === null && poolError !== null ? (
        <View style={styles.note}>
          <Text style={styles.noteText}>{'Nothing to show until Meteora loads.'}</Text>
          <Pressable onPress={retryPool} accessibilityRole="button" accessibilityLabel="Retry Meteora pool" hitSlop={8}>
            <Text style={styles.retryLabel}>{'Retry →'}</Text>
          </Pressable>
        </View>
      ) : pool === null || freshness === null ? (
        <ActivityIndicator color={tokens.colors.accent} />
      ) : (
        <>
          {/* Mock ".opts": one row of three equal buttons; the selected one
              takes the blue selection — primary edge, primary tint, ink text. */}
          <View style={styles.opts}>
            {OPTIONS.map(({ id, label }) => (
              <Pressable
                key={id}
                onPress={() => choose(id)}
                accessibilityRole="button"
                accessibilityState={{ selected: option === id }}
                accessibilityLabel={label}
                style={[styles.opt, option === id && styles.optOn]}
              >
                <Text style={[styles.optText, option === id && styles.optTextOn]}>{label}</Text>
              </Pressable>
            ))}
          </View>

          {/* Mock ".pre": the four presets, shown only for Remove; the
              selected one takes the same blue selection (50% on first choose). */}
          {option === 'remove' ? (
            <View style={styles.presets}>
              {REMOVE_PRESETS.map((value) => {
                const on = preset === value;
                return (
                  <Pressable
                    key={value}
                    onPress={() => {
                      if (running) return;
                      setOption('remove');
                      setPreset(value);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    style={[styles.preset, on && styles.optOn]}
                  >
                    <Text style={[styles.presetText, on && styles.optTextOn]}>
                      {value === 100 ? 'Max' : `${value}%`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {/* Mock ".mnote": the one dim line; copy and amounts come from
              manageDollarLine (the no-data glyph when unknown, #1158). */}
          <Text style={styles.dollarLine}>{dollarLine}</Text>

          {actionError === null ? null : (
            <View style={styles.note}>
              <Text style={styles.errorText}>{actionError}</Text>
              <Pressable onPress={() => setActionError(null)} accessibilityRole="button" accessibilityLabel="Retry action" hitSlop={8}>
                <Text style={styles.retryLabel}>{'Retry →'}</Text>
              </Pressable>
            </View>
          )}

          {actionNote === null ? null : (
            <View style={styles.note}>
              <Text style={styles.errorText}>{actionNote.message}</Text>
              {actionNote.retry ? (
                <Pressable
                  onPress={() => {
                    setActionNote(null);
                    setLocked(false);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Retry action"
                  hitSlop={8}
                >
                  <Text style={styles.retryLabel}>{'Retry →'}</Text>
                </Pressable>
              ) : null}
            </View>
          )}

          {/* The caption is gone (#1158): the swipe's own label names the action. */}
          <SwipeToConfirm
            label={running && progress !== null ? progress : manageSwipeLabel(option, preset)}
            accent="accent"
            disabled={running || locked}
            onComplete={() => void run()}
          />
        </>
      )}
    </WalletSecondarySheet>
  );
}

const styles = StyleSheet.create({
  // Design "head": the range and tag sit at the right of the shell's title;
  // the shell is unchanged, so they ride the first body line, flush right.
  head: { height: 32, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
  headRange: {
    color: semantic.text.primary,
    fontFamily: 'monospace',
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  // Design ".tag": the outlined mono tag; ok in the up colour, bad in the down.
  headTag: {
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 16,
    borderWidth: 1,
    borderRadius: 4,
    paddingVertical: 1,
    paddingHorizontal: 4,
  },
  headTagOk: { color: semantic.sentiment.positive, borderColor: semantic.sentiment.positive },
  headTagBad: { color: semantic.sentiment.negative, borderColor: semantic.sentiment.negative },
  // Design ".opts": one row of equal buttons, 40 tall, hairline edge, dim 14.
  opts: { flexDirection: 'row', gap: 4 },
  opt: {
    flex: 1,
    height: 40,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: tokens.colors.borderMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optText: { fontSize: 14, fontWeight: '600', color: semantic.text.dim },
  // Design ".pre": the preset row, 40 tall, mono 14 (shown only for Remove).
  presets: { flexDirection: 'row', gap: 4 },
  preset: {
    flex: 1,
    height: 40,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: tokens.colors.borderMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetText: { color: semantic.text.dim, fontFamily: 'monospace', fontSize: 14, fontWeight: '600' },
  // Design ".on": the blue selection (primary edge, primary tint, ink text).
  optOn: { borderColor: tokens.colors.primary, backgroundColor: SELECTION_BG },
  optTextOn: { color: semantic.text.primary },
  // Design ".mnote": the one dim 12 line.
  dollarLine: { color: semantic.text.dim, fontSize: 12 },
  note: { alignItems: 'center', gap: 8, paddingVertical: 8 },
  noteText: { color: semantic.text.dim, fontSize: 12, textAlign: 'center' },
  errorText: { color: semantic.sentiment.negative, fontSize: 12, textAlign: 'center' },
  retryLabel: { color: tokens.colors.primaryDim, fontSize: 12, fontWeight: '600' },
});
