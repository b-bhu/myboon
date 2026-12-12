/**
 * MeteoraPoolNumbers — the pool detail's four-number block (#1095), drawn
 * from the mock frame `Pool detail > top` (docs/design/meteora.mock.html,
 * commit acc49182):
 *
 * - four compact cells in one row, no scrolling: Fees, Fee/TVL and Volume
 *   for the reading window (#1091), TVL labelled "now". The fee line and the
 *   More toggle left this block with the pool detail rework (the fee and bin
 *   step live in the header, the price in the chart toolbar).
 *
 * Presentational: labels and values come from meteora.pool-numbers.ts
 * (pure, unit-tested). While the pool read has not landed the block shows
 * static skeletons — the screen never opens on a blank area (#1095).
 *
 * #1110: the block sits inside the pool screen's full-bleed chart wrapper,
 * so its own horizontal padding is the screen's METEORA_SCREEN_MARGIN
 * gutter — the numbers and the farm line start at the same 16 dp edge as
 * the rest of the screen's blocks, with no double padding.
 *
 * #1123: a gold "More ⌄" toggle sits at the right end of the farm line
 * (collapsed when the screen opens; "Less" with a rotated chevron while
 * open). The screen owns the state and renders the section underneath;
 * this component only draws the toggle when the screen passes a handler.
 */

import { StyleSheet, Text, View } from 'react-native';

import {
  buildMeteoraPoolNumbers,
  type MeteoraPoolNumbersModel,
} from '@/features/meteora/meteora.pool-numbers';
import { METEORA_SCREEN_MARGIN } from '@/features/meteora/meteora.layout';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';

import type { MeteoraPoolSummary, MeteoraWindow } from '@myboon/shared/meteora';

export interface MeteoraPoolNumbersProps {
  pool: MeteoraPoolSummary | null;
  /** The chosen reading window (#1091); the three windowed cells follow it. */
  window: MeteoraWindow;
  /** True while the pool read has not landed — skeleton, never blank. */
  loading: boolean;
}

export function MeteoraPoolNumbers({ pool, window, loading }: MeteoraPoolNumbersProps) {
  const model: MeteoraPoolNumbersModel | null =
    pool && !loading ? buildMeteoraPoolNumbers(pool, window) : null;

  if (!model) {
    return (
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel="Loading pool numbers"
        style={styles.block}
      >
        <View style={styles.row}>
          {[0, 1, 2, 3].map((cell) => (
            <View key={cell} style={styles.cell}>
              <View style={[styles.skeleton, styles.skeletonLabel]} />
              <View style={[styles.skeleton, styles.skeletonValue]} />
            </View>
          ))}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.block}>
      <View
        accessible
        accessibilityRole="text"
        accessibilityLabel={model.accessibilityLabel}
        style={styles.row}
      >
        {model.cells.map((cell) => (
          <View key={cell.label} style={styles.cell}>
            <Text style={styles.cellLabel}>{cell.label}</Text>
            <Text style={styles.cellValue} selectable>
              {cell.value}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    gap: 6,
    // #1110: this is the screen's side gutter — the block sits inside the
    // full-bleed chart wrapper, so nothing else adds horizontal padding.
    paddingHorizontal: METEORA_SCREEN_MARGIN,
    paddingVertical: 4,
  },
  row: {
    flexDirection: 'row',
    gap: 8,
  },
  cell: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  cellLabel: {
    color: METEORA_COLORS.textDim,
    fontSize: 11,
    lineHeight: 14,
  },
  cellValue: {
    color: METEORA_COLORS.text,
    fontFamily: 'monospace',
    fontSize: 13,
    fontWeight: '700',
  },
  skeleton: {
    backgroundColor: METEORA_COLORS.surfaceLift,
    borderRadius: 4,
    opacity: 0.6,
  },
  skeletonLabel: {
    height: 10,
    width: '70%',
  },
  skeletonValue: {
    height: 14,
    width: '88%',
  },
});
