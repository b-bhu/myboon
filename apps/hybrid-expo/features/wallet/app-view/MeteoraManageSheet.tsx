/**
 * Wallet app view — Meteora Manage sheet (#903, #904; redesigned in #1158 per
 * meteora.mock.html commit 6f2fb95c, frames "Manage > claim", "Manage >
 * remove", "Manage > claim and close"; result strips in #1159, frames
 * "Manage > remove > done", "> failed", "> partly done").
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
 * The result never closes the sheet (#1159): `manageOutcome` keeps the #1007
 * mapping (confirmed and syncing, partial and submitted reload the lists; a
 * cancelled approval does not) and `manageStrip` maps the result kind onto
 * one neutral strip under the option row — "Done", "Nothing changed",
 * "Could not finish", "Partly done" or "Sent, not confirmed yet", no red, a
 * thrown error no longer shows raw red text. While a strip shows, the option
 * row stays visible with the chosen option selected but not tappable, and
 * the presets, dollar line and swipe collapse; the strip carries the
 * buttons: one hairline Close (Done); a gold-outline Retry beside Close
 * (Nothing changed, thrown error — Retry clears the strip and re-arms the
 * swipe with the same option and preset); "Close and check the position"
 * over the locked hairline-faint "Locked until you close" placeholder
 * (partial, syncing, submitted — no second swipe). Closing by the buttons,
 * the scrim or the sheet's own close calls no adapter action.
 *
 * The sheet is mounted only while a position is being managed, so the pool
 * loads on open and closing without a swipe calls no adapter action.
 */

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { meteoraPositionActionsAdapter } from '@/features/meteora/meteora.position-actions';
import { meteoraPositionSync } from '@/features/meteora/meteora.position-sync';
import { notifyWalletDataChanged } from '@/features/wallet/wallet.refresh';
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
  manageStrip,
  manageSwipeLabel,
  toMeteoraPositionSummary,
  type ManageOption,
  type ManageStrip,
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
  const walletRef = useRef(wallet);
  useLayoutEffect(() => { walletRef.current = wallet; }, [wallet]);
  const { pool, freshness, error: poolError, retry: retryPool } = useMeteoraPool(position.poolAddress);
  const [option, setOption] = useState<ManageOption>('claim');
  const [preset, setPreset] = useState<number>(50);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  // The result strip (#1159): set for every result kind, cleared by Retry —
  // never by the result itself, so the sheet always stays open. While it
  // shows, the presets, dollar line and swipe are collapsed and the option
  // row is not tappable.
  const [strip, setStrip] = useState<ManageStrip | null>(null);

  const dollarLine = manageDollarLine(option, {
    feesUsd: position.unclaimedFees?.totalUsd ?? null,
    valueUsd,
    preset,
  });

  // One swipe per action: the strip takes over on every result (#1159).
  // Retry (a cancelled approval or a thrown error) clears it and re-arms the
  // slider on the option and preset still chosen; the syncing, partial and
  // submitted outcomes leave no Retry — the locked placeholder holds until
  // the user closes the sheet (#1007).
  const run = useCallback(async () => {
    if (!pool || !freshness || running) return;
    setRunning(true);
    setStrip(null);
    setProgress(null);
    const onProgress = (update: { message: string }) => setProgress(update.message);
    try {
      const context = buildMeteoraPrepareContext(pool, freshness, wallet, () => walletRef.current);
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
      setProgress(null);
      if ((result.state === 'confirmed' || result.state === 'syncing') && option === 'close' && context.walletAddress) {
        meteoraPositionSync.confirmed({
          wallet: context.walletAddress, pool: position.poolAddress, address: position.address, state: 'closed', signature: result.signature,
        });
      }
      if (outcome.reload) {
        onChanged();
        if (result.state === 'confirmed' || result.state === 'syncing') notifyWalletDataChanged();
      }
      setStrip(manageStrip(result.state, { option, preset, message: result.message }));
    } catch (error) {
      setRunning(false);
      setProgress(null);
      setStrip(
        manageStrip('thrown', {
          option,
          preset,
          message: error instanceof Error ? error.message : 'The action failed.',
        }),
      );
    }
  }, [pool, freshness, running, wallet, position, option, preset, onChanged]);

  const choose = (next: ManageOption) => {
    if (!running && strip === null) setOption(next);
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
              takes the blue selection — primary edge, primary tint, ink text.
              No tappable choice while a strip shows (#1159). */}
          <View style={styles.opts}>
            {OPTIONS.map(({ id, label }) => (
              <Pressable
                key={id}
                onPress={() => choose(id)}
                accessibilityRole="button"
                accessibilityState={{ selected: option === id, disabled: strip === null ? undefined : true }}
                accessibilityLabel={label}
                style={[styles.opt, option === id && styles.optOn]}
              >
                <Text style={[styles.optText, option === id && styles.optTextOn]}>{label}</Text>
              </Pressable>
            ))}
          </View>

          {/* Mock mgSheet's ".note-row" strip (#1159): the neutral result
              strip directly under the option row — bold title, dim message,
              hairline under, no red and no amounts (#1154 spike). */}
          {strip === null ? null : (
            <View style={styles.strip}>
              <Text style={styles.stripTitle}>{strip.title}</Text>
              <Text style={styles.stripMessage}>{strip.message}</Text>
            </View>
          )}

          {/* Mock ".pre": the four presets, shown only for Remove; the
              selected one takes the same blue selection (50% on first
              choose). Collapsed while a strip shows (#1159). */}
          {strip === null && option === 'remove' ? (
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
              manageDollarLine (the no-data glyph when unknown, #1158).
              Collapsed while a strip shows (#1159). */}
          {strip === null ? <Text style={styles.dollarLine}>{dollarLine}</Text> : null}

          {/* Mock tails: the strip's buttons (#1159) — done: one hairline
              Close; nothing changed and could not finish: gold-outline Retry
              beside a hairline Close (Retry clears the strip, and the same
              option and preset come back re-armed); partly done and sent:
              one hairline "Close and check the position". Every Close calls
              no adapter action. */}
          {strip === null ? null : strip.buttons === 'retry' ? (
            <View style={styles.stripRow}>
              <Pressable
                onPress={() => setStrip(null)}
                accessibilityRole="button"
                accessibilityLabel="Retry"
                style={styles.stripRetry}
              >
                <Text style={styles.stripRetryText}>{'Retry'}</Text>
              </Pressable>
              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close"
                style={styles.stripGhost}
              >
                <Text style={styles.stripGhostText}>{'Close'}</Text>
              </Pressable>
            </View>
          ) : strip.buttons === 'close' ? (
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={styles.stripClose}
            >
              <Text style={styles.stripGhostText}>{'Close'}</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close and check the position"
              style={styles.stripCheck}
            >
              <Text style={styles.stripGhostText}>{'Close and check the position'}</Text>
            </Pressable>
          )}

          {/* The caption is gone (#1158): the swipe's own label names the
              action. After a partial, syncing or submitted result the swipe
              is the locked placeholder — a plain view, never swipable, so no
              second swipe is possible (#1159). */}
          {strip === null ? (
            <SwipeToConfirm
              label={running && progress !== null ? progress : manageSwipeLabel(option, preset)}
              accent="accent"
              disabled={running}
              onComplete={() => void run()}
            />
          ) : strip.locked ? (
            <View style={styles.lockedSwipe}>
              <View style={styles.lockedThumb}>
                <MaterialIcons name="chevron-right" size={22} color={tokens.colors.textFaint} />
              </View>
              <View style={styles.lockedCopy} pointerEvents="none">
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.lockedLabel}>
                  {'Locked until you close'}
                </Text>
              </View>
            </View>
          ) : null}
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
  // Design mgSheet's ".note-row": the neutral strip — full bleed, hairline
  // under, bold ink title, dim 12 message (#1159).
  strip: {
    minHeight: 48,
    marginHorizontal: -18,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: tokens.colors.borderMuted,
  },
  stripTitle: { color: semantic.text.primary, fontSize: 14, fontWeight: '600' },
  stripMessage: { color: semantic.text.dim, fontSize: 12 },
  // Design ".btn" tails (#1159): Retry is the one gold outline; the rest are
  // hairline ghosts. The partly-done button is 40 tall in the frame.
  stripRow: { flexDirection: 'row', gap: 8 },
  stripRetry: {
    flex: 1,
    height: 48,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: tokens.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stripRetryText: { color: tokens.colors.accent, fontSize: 15, fontWeight: '600' },
  stripClose: {
    height: 48,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: tokens.colors.borderMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The hairline Close inside the Retry-and-Close row shares the width.
  stripGhost: {
    flex: 1,
    height: 48,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: tokens.colors.borderMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stripCheck: {
    height: 40,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: tokens.colors.borderMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stripGhostText: { color: semantic.text.primary, fontSize: 15, fontWeight: '600' },
  // Design ".swipe.lock" (#1159): the locked placeholder keeps the swipe's
  // geometry — hairline track, faint label, lift knob with the faint arrow.
  lockedSwipe: {
    height: 52,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: tokens.colors.borderMuted,
    backgroundColor: tokens.colors.ground,
    overflow: 'hidden',
  },
  lockedThumb: {
    position: 'absolute',
    top: 3,
    left: 3,
    width: 44,
    height: 44,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tokens.colors.lift,
  },
  lockedCopy: {
    ...StyleSheet.absoluteFillObject,
    paddingLeft: 50,
    paddingRight: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockedLabel: { fontSize: 13, lineHeight: 16, fontWeight: '600', color: tokens.colors.textFaint },
  note: { alignItems: 'center', gap: 8, paddingVertical: 8 },
  noteText: { color: semantic.text.dim, fontSize: 12, textAlign: 'center' },
  retryLabel: { color: tokens.colors.primaryDim, fontSize: 12, fontWeight: '600' },
});
