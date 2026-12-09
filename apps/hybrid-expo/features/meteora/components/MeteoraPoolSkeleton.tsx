/**
 * MeteoraPoolSkeleton — the pool detail's first-load skeleton (#1126; mock
 * frame `Pool detail > loading`, docs/design/meteora.mock.html commit
 * 6c55825c).
 *
 * Skeleton rows in the exact places and sizes of the loaded screen, so
 * nothing jumps when the data arrives:
 *
 * - the price row (price bar + the window-dropdown bar at its right edge);
 * - the four numbers (label and value bars in each of the four cells);
 * - the fee line under the numbers (the loaded screen's farm line);
 * - the chart block (one tall rounded bar);
 * - the positions block header ("Your positions here") and two range rows.
 *
 * Skeleton rows only — no spinner blocks (mock note). The header above this
 * stays real (back, star and profile never need the pool), and the screen
 * renders this inside the shared full-bleed chart wrapper: like the numbers
 * block, this one insets itself with METEORA_SCREEN_MARGIN — the screen's
 * side gutter — and nothing else adds horizontal padding on top of it.
 */

import { StyleSheet, Text, View } from 'react-native';

import { METEORA_SCREEN_MARGIN } from '@/features/meteora/meteora.layout';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';

export function MeteoraPoolSkeleton() {
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading pool details"
      style={styles.host}
    >
      {/* The price row: price bar left, window-control bar at the right edge. */}
      <View style={styles.priceRow}>
        <View style={[styles.bar, styles.priceBar]} />
        <View style={[styles.bar, styles.priceWindowBar]} />
      </View>
      {/* The four numbers: label + value bars in each cell. */}
      <View style={styles.fourRow}>
        {[0, 1, 2, 3].map((cell) => (
          <View key={cell} style={styles.fourCell}>
            <View style={[styles.bar, styles.fourLabel]} />
            <View style={[styles.bar, styles.fourValue]} />
          </View>
        ))}
      </View>
      {/* The fee line (the loaded screen's farm line). */}
      <View style={[styles.bar, styles.feeLineBar]} />
      {/* The chart block. */}
      <View style={[styles.bar, styles.chartBar]} />
      {/* The positions block: header + two range rows. */}
      <View style={styles.positionsHeader}>
        <Text style={styles.positionsHeaderText}>Your positions here</Text>
      </View>
      {[0, 1].map((row) => (
        <View key={row} style={[styles.positionRow, row === 0 && styles.positionRowFirst]}>
          <View style={[styles.bar, styles.positionRangeBar]} />
          <View style={[styles.bar, styles.positionValueBar]} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // #1110: the screen's side gutter — this block sits inside the full-bleed
  // chart wrapper, so nothing else adds horizontal padding.
  host: {
    gap: 10,
    paddingHorizontal: METEORA_SCREEN_MARGIN,
  },
  bar: {
    backgroundColor: METEORA_COLORS.surfaceLift,
    borderRadius: 4,
    opacity: 0.6,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 48,
  },
  priceBar: {
    height: 28,
    width: 128,
  },
  priceWindowBar: {
    height: 40,
    width: 68,
    borderRadius: 6,
  },
  fourRow: {
    flexDirection: 'row',
    marginVertical: 4,
  },
  fourCell: {
    flex: 1,
    gap: 6,
    paddingHorizontal: 4,
  },
  fourLabel: {
    height: 10,
    width: '60%',
  },
  fourValue: {
    height: 16,
    width: '80%',
  },
  feeLineBar: {
    height: 12,
    width: '55%',
  },
  chartBar: {
    height: 300,
    borderRadius: 8,
  },
  positionsHeader: {
    height: 32,
    justifyContent: 'center',
  },
  positionsHeaderText: {
    color: METEORA_COLORS.textFaint,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  positionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 60,
    borderTopWidth: 1,
    borderTopColor: METEORA_COLORS.border,
  },
  positionRowFirst: {
    borderTopWidth: 0,
  },
  positionRangeBar: {
    height: 14,
    width: '42%',
  },
  positionValueBar: {
    height: 14,
    width: '20%',
  },
});
