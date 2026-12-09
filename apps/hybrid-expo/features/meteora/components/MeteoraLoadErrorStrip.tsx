/**
 * MeteoraLoadErrorStrip — the could-not-load strip over dimmed earlier pool
 * data (#1126; mock frame `Pool detail > could not load`, docs/design/
 * meteora.mock.html commit 6c55825c).
 *
 * One 48 dp strip under the header: what happened ("Could not load this
 * pool"), how old the data on screen is ("Showing the last data from
 * 2 min ago") and a Retry button that shows its busy state while the retry
 * runs. The earlier data stays on screen, dimmed, underneath this strip —
 * this component only draws the strip. The raw error reason never shows up
 * here (it is logged by the screen, not rendered).
 */

import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { METEORA_SCREEN_MARGIN } from '@/features/meteora/meteora.layout';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';

export interface MeteoraLoadErrorStripProps {
  /** The on-screen data's age text ("45s ago", "2 min ago"; #1126 pure). */
  ageText: string;
  /** True while the retry runs — the button shows its busy state. */
  retrying: boolean;
  /** Retry reloads the pool; the strip stays up until the load succeeds. */
  onRetry: () => void;
}

export function MeteoraLoadErrorStrip({ ageText, retrying, onRetry }: MeteoraLoadErrorStripProps) {
  return (
    <View
      accessibilityLiveRegion="polite"
      style={styles.strip}
    >
      <View style={styles.copy}>
        <Text style={styles.title}>Could not load this pool</Text>
        <Text style={styles.subtitle}>{`Showing the last data from ${ageText}`}</Text>
      </View>
      <Pressable
        onPress={onRetry}
        disabled={retrying}
        accessibilityRole="button"
        accessibilityLabel="Retry"
        accessibilityState={{ busy: retrying }}
        style={({ pressed }) => [styles.retryButton, pressed && styles.retryButtonPressed]}
      >
        {retrying ? (
          <ActivityIndicator size="small" color={METEORA_COLORS.accent} />
        ) : (
          <Text style={styles.retryText}>Retry</Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // The mock frame's ".note-row": one 48 dp strip with its own gutter.
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    paddingHorizontal: METEORA_SCREEN_MARGIN,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: METEORA_COLORS.border,
    backgroundColor: METEORA_COLORS.surfaceRaised,
  },
  copy: {
    flex: 1,
    gap: 2,
  },
  title: {
    color: METEORA_COLORS.text,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
  },
  subtitle: {
    color: METEORA_COLORS.textDim,
    fontSize: 12,
    lineHeight: 16,
  },
  // The mock frame's ".btn.s": the small gold-outline button.
  retryButton: {
    minHeight: 40,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: METEORA_COLORS.accent,
  },
  retryButtonPressed: {
    opacity: 0.72,
  },
  retryText: {
    color: METEORA_COLORS.accent,
    fontSize: 14,
    fontWeight: '600',
  },
});
