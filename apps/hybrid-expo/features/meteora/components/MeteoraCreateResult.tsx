/**
 * The Create position sheet's result view (#1163). When the sheet's
 * execution ends, the content swaps to this view — no Modal: the result
 * state of the pool screen drives it, and Retry returns to the Review step
 * (#1162) while its same preview is still current. Look: the mock frame
 * `Create position > done` (`#create-position-done`) — the neutral strip
 * (`.note-row`, the Manage sheet's #1159 pattern, seen in
 * `#manage-remove-failed` / `#manage-remove-partly-done`), the success range
 * line with its In range / Out of range tag and bar (`.lrow` + `.rbar`), then
 * the buttons (`.btn` gold outline, `.btn.ghost` hairline).
 *
 * The words come from createResultView(...); this component only renders
 * them. No red anywhere: a cancelled or failed run draws the same neutral
 * strip as success. The "View transaction" link is kept from today
 * (`operationExplorerUrl`) as a small dim link under the buttons.
 */

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { rangeBarGeometry } from '@/features/wallet/app-view/meteora-positions-view';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import type {
  MeteoraCreateResultKind,
  MeteoraCreateResultRange,
  MeteoraCreateResultRangeTag,
  MeteoraCreateResultView,
} from '@/features/meteora/meteora.create-result';

export interface MeteoraCreateResultProps {
  kind: MeteoraCreateResultKind;
  /** The strip model createResultView maps the result kind onto. */
  view: MeteoraCreateResultView;
  /** The executed range; only the success view draws the range line. */
  range: MeteoraCreateResultRange | null;
  /** The pool's current price as the bar's marker; null leaves both the tag
   * and the marker out. */
  price: number | null;
  /** The execution's explorer link, kept from today; null renders nothing. */
  explorerUrl: string | null;
  onViewPosition: () => void;
  onBackToPool: () => void;
  onRetry: () => void;
  onClose: () => void;
  onCloseAndCheck: () => void;
}

export function MeteoraCreateResult({
  kind,
  view,
  range,
  price,
  explorerUrl,
  onViewPosition,
  onBackToPool,
  onRetry,
  onClose,
  onCloseAndCheck,
}: MeteoraCreateResultProps) {
  // The range line and bar belong to the success view only; the pool price
  // as the marker, both left out when either side is unknown.
  const geometry = kind === 'success' && range !== null
    ? rangeBarGeometry(range.min, range.max, price)
    : null;

  return (
    <View testID="meteora-create-result">
      {/* Mock `.note-row` (full bleed against the sheet's 12px padding):
          bold title, dim message, hairline under. */}
      <View style={styles.strip}>
        <Text style={styles.stripTitle} selectable>{kind === 'syncing' ? 'Confirmed · Updating position' : view.title}</Text>
        <Text style={styles.stripMessage} selectable>{view.message}</Text>
      </View>

      {geometry === null || range === null ? null : (
        <View style={styles.rangeBlock}>
          <View style={styles.rangeRow}>
            <Text numberOfLines={1} style={styles.rangeText} selectable>{range.text}</Text>
            {view.rangeTag === null ? null : (
              <RangeTag tag={view.rangeTag} />
            )}
          </View>
          {/* Mock `.rbar` + `.mk`: the marker overhangs the 6px track, so the
              16px wrap is the positioning context and the marker pins there. */}
          <View style={styles.barWrap}>
            <View style={styles.barTrack}>
              <View
                style={[styles.barFill, { left: `${geometry.fillLeft}%`, width: `${geometry.fillWidth}%` }]}
              />
            </View>
            {geometry.markerLeft == null ? null : (
              <View style={[styles.barMark, { left: `${geometry.markerLeft}%` }]} />
            )}
          </View>
        </View>
      )}

      {/* Mock tails: success is the gold "View position" over a hairline
          "Back to pool"; the failure strips keep the #1159 button shapes
          (Retry beside Close, the 40px tall close-and-check). */}
      <View style={styles.buttons}>
        {view.buttons === 'view-position' ? (
          <>
            <Pressable
              onPress={onViewPosition}
              accessibilityRole="button"
              accessibilityLabel="View position"
              style={({ pressed }) => [styles.buttonPrimary, pressed && styles.buttonPressed]}
            >
              <Text style={styles.buttonPrimaryText}>View position</Text>
            </Pressable>
            <Pressable
              onPress={onBackToPool}
              accessibilityRole="button"
              accessibilityLabel="Back to pool"
              style={({ pressed }) => [styles.buttonGhost, pressed && styles.buttonPressed]}
            >
              <Text style={styles.buttonGhostText}>Back to pool</Text>
            </Pressable>
          </>
        ) : view.buttons === 'retry' ? (
          <View style={styles.buttonRow}>
            <Pressable
              onPress={onRetry}
              accessibilityRole="button"
              accessibilityLabel="Retry"
              style={({ pressed }) => [styles.buttonPrimary, styles.buttonFlex, pressed && styles.buttonPressed]}
            >
              <Text style={styles.buttonPrimaryText}>Retry</Text>
            </Pressable>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={({ pressed }) => [styles.buttonGhost, styles.buttonFlex, pressed && styles.buttonPressed]}
            >
              <Text style={styles.buttonGhostText}>Close</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            onPress={onCloseAndCheck}
            accessibilityRole="button"
            accessibilityLabel="Close and check the position"
            style={({ pressed }) => [styles.buttonCheck, pressed && styles.buttonPressed]}
          >
            <Text style={styles.buttonGhostText}>Close and check the position</Text>
          </Pressable>
        )}
        {explorerUrl === null ? null : (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Open transaction in Solana Explorer"
            onPress={() => {
              void Linking.openURL(explorerUrl);
            }}
            style={styles.explorerLink}
          >
            <MaterialIcons name="open-in-new" size={14} color={METEORA_COLORS.textDim} />
            <Text style={styles.explorerLinkText}>View transaction</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

function RangeTag({ tag }: { tag: MeteoraCreateResultRangeTag }) {
  return (
    <Text style={[styles.rangeTag, tag.tone === 'up' ? styles.rangeTagUp : styles.rangeTagDown]}>
      {tag.label}
    </Text>
  );
}

const styles = StyleSheet.create({
  // Design mgSheet's `.note-row` (frame `#create-position-done`, full bleed
  // against the sheet panel's 12px padding): 48 tall, hairline under, bold
  // ink title, dim 12 message (#1159 strip pattern).
  strip: {
    minHeight: 48,
    marginHorizontal: -12,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: METEORA_COLORS.border,
  },
  stripTitle: { color: METEORA_COLORS.text, fontSize: 14, fontWeight: '600' },
  stripMessage: { color: METEORA_COLORS.textDim, fontSize: 12 },
  // The frame's `.lrow` block: 12px above the range line, text left and the
  // tag pushed right, mono range in-between; then `.rbar` (8px top, 4px
  // bottom margin).
  rangeBlock: { paddingTop: 12 },
  rangeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rangeText: {
    flex: 1,
    color: METEORA_COLORS.text,
    fontFamily: 'monospace',
    fontSize: 13,
    fontWeight: '600',
  },
  // Design `.tag.ok` / `.tag.bad`: mono 11 in a 1px rounded frame.
  rangeTag: {
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 16,
    borderWidth: 1,
    borderRadius: 4,
    paddingVertical: 1,
    paddingHorizontal: 4,
  },
  rangeTagUp: { color: METEORA_COLORS.positive, borderColor: METEORA_COLORS.positive },
  rangeTagDown: { color: METEORA_COLORS.negative, borderColor: METEORA_COLORS.negative },
  barWrap: {
    height: 16,
    justifyContent: 'center',
    marginTop: 8,
    marginBottom: 4,
  },
  barTrack: {
    height: 6,
    borderRadius: 4,
    backgroundColor: METEORA_COLORS.surfaceLift,
    overflow: 'hidden',
  },
  // Design `.f`: the min→max stretch, dim on the lift track, rounded ends.
  barFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 4,
    backgroundColor: METEORA_COLORS.textDim,
  },
  // Design `.mk`: the 2×16 price marker overhanging the track.
  barMark: {
    position: 'absolute',
    top: 0,
    width: 2,
    height: 16,
    borderRadius: 1,
    backgroundColor: METEORA_COLORS.text,
  },
  // The frame's space between the bar and the first button.
  buttons: { gap: 8, paddingTop: 12 },
  buttonRow: { flexDirection: 'row', gap: 8 },
  buttonFlex: { flex: 1 },
  // Design `.btn`: the one gold-outline primary, 48 tall; `.btn.ghost` is the
  // hairline twin; close-and-check is 40 tall (`#manage-remove-partly-done`).
  buttonPrimary: {
    height: 48,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: METEORA_COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPrimaryText: { color: METEORA_COLORS.accent, fontSize: 15, fontWeight: '600' },
  buttonGhost: {
    height: 48,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonGhostText: { color: METEORA_COLORS.text, fontSize: 15, fontWeight: '600' },
  buttonCheck: {
    height: 40,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPressed: { opacity: 0.9 },
  // The "View transaction" link, kept from today as a small dim link under
  // the buttons (the frame draws none).
  explorerLink: {
    minHeight: 32,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 4,
  },
  explorerLinkText: {
    color: METEORA_COLORS.textDim,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '700',
  },
});
