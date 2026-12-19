/**
 * Wallet app view — the "Earning now" nine-pool list under the empty
 * Meteora positions message (issue #1157, design docs/design/meteora.mock.html
 * frame `Your Meteora > empty`, commit 6f2fb95c: `.sech` header,
 * `.colh` column header, `.prow` rows). The list is the Pools screen's
 * Earning segment at its defaults (fee/TVL, 24h window, the $100k
 * liquidity floor), nine pools — hooks and the row model in
 * ./useEarningNowPools.
 *
 * Look, fixed (the issue: no sliding table): a `.sech` header line
 * "Earning now · {window}" (window = METEORA_DEFAULT_WINDOW, shown as the
 * Pools column header shows it), a 36-tall column header — a star slot,
 * "Pool" on the left, then Fees / Fee/TVL / Vol labelled with the window
 * and TVL with "now", the Fee/TVL label underlined (the Earning sort's
 * column, mock `colh` `on`) — then 52-tall rows: the favourite star
 * (#1093's shared store), the pair name and the "{fee} · bin {step}" line
 * from meteoraToRow, and the four numbers cells 0–3 (Fees and Fee/TVL
 * bold, Vol and TVL dim). No pair icons, ▾ mark, "New", Small or Farm
 * word: the issue excludes them. Tapping a row opens
 * /markets/meteora/{poolAddress}; the star taps never do (#1093).
 *
 * States (the issue's contract): while the list loads nothing draws; a
 * failed request draws nothing either (no error surface — the Browse
 * pools button above stays working); success with zero pools hides the
 * header and the column header with them.
 */

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { METEORA_DEFAULT_WINDOW } from '@/features/meteora/meteora.window';
import { useMeteoraFavorites } from '@/features/meteora/useMeteoraFavorites';
import { semantic, tokens } from '@/theme';

import {
  earningNowColumns,
  earningNowRows,
  useEarningNowPools,
} from './useEarningNowPools';

/** "Earning now" sorts by fee/TVL (#1090): the mock's `colh(1, …)` marks
 * that column — index 1 among Fees, Fee/TVL, Vol, TVL — as the active one. */
const EARNING_NOW_ACTIVE_COLUMN = 1;

export const MeteoraEarningNow = memo(function MeteoraEarningNow() {
  const router = useRouter();
  // #1093: the device-local favourite store shared with the Pools screen
  // and the pool detail header — a star flips in all three at once.
  const { isFavorite, toggleFavorite } = useMeteoraFavorites();
  const { pools, failed } = useEarningNowPools();

  // Loading, failed (no error drawn) or loaded empty: the space stays with
  // the empty message and its button above.
  if (failed || pools === null || pools.length === 0) return null;

  const columns = earningNowColumns(METEORA_DEFAULT_WINDOW);
  const rows = earningNowRows(pools);

  return (
    <View>
      <View style={styles.section}>
        <Text style={styles.sectionText} numberOfLines={1}>
          {`Earning now · ${METEORA_DEFAULT_WINDOW}`}
        </Text>
      </View>

      {/* Mock `.colh`: star slot, "Pool" left, the four numbers right; each
          number column stacks its label over the window sub. */}
      <View style={styles.head}>
        <View style={styles.starSlot} />
        <Text style={[styles.headLabel, styles.headLead]}>Pool</Text>
        {columns.map((column, index) => (
          <View key={column.label} style={styles.headValue}>
            <Text style={[styles.headLabel, index === EARNING_NOW_ACTIVE_COLUMN && styles.headActive]}>
              {column.label}
            </Text>
            <Text style={styles.headSub} numberOfLines={1}>
              {column.sub}
            </Text>
          </View>
        ))}
      </View>

      {/* Mock `.prow`, same fixed columns as the header: the whole row
          opens the pool; the star taps only toggle the favourite. */}
      {rows.map((row) => (
        <Pressable
          key={row.address}
          onPress={() => router.push({ pathname: '/markets/meteora/[poolAddress]', params: { poolAddress: row.address } })}
          accessibilityRole="button"
          accessibilityLabel={row.a11yLabel}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <View style={styles.starSlot}>
            <Pressable
              onPress={() => toggleFavorite(row.address)}
              accessibilityRole="button"
              accessibilityLabel={
                isFavorite(row.address) ? `Remove ${row.title} from favourites` : `Add ${row.title} to favourites`
              }
              accessibilityState={{ selected: isFavorite(row.address) }}
              hitSlop={6}
              style={({ pressed }) => [styles.star, pressed && styles.pressed]}
            >
              <MaterialIcons
                name={isFavorite(row.address) ? 'star' : 'star-border'}
                size={16}
                color={isFavorite(row.address) ? tokens.colors.accent : semantic.text.faint}
              />
            </Pressable>
          </View>
          <View style={styles.lead}>
            <Text numberOfLines={1} style={styles.title}>
              {row.title}
            </Text>
            <Text numberOfLines={1} style={styles.feeBin}>
              {row.feeBinLine}
            </Text>
          </View>
          {row.cells.map((cell, index) => (
            <Text
              key={index}
              numberOfLines={1}
              style={[styles.cell, cell.tone === 'dim' && styles.cellDim]}
            >
              {cell.text}
            </Text>
          ))}
        </Pressable>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  // Mock `.sech`: 32 tall, mono 600 11, faint, uppercase, 12 side padding.
  section: {
    height: 32,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  sectionText: {
    color: semantic.text.faint,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    fontVariant: ['tabular-nums'],
  },
  // Mock `.colh`: 36 tall, hairline bottom, fixed columns 36 | 1fr | 50×4.
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 36,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: tokens.colors.borderMuted,
  },
  headLabel: {
    color: semantic.text.faint,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    lineHeight: 14,
    textTransform: 'uppercase',
  },
  headLead: { flex: 1, textAlign: 'left' },
  // The Earning sort's own column — mock `.colh span.on b`: ink, underlined.
  headActive: { color: semantic.text.primary, textDecorationLine: 'underline' },
  headValue: { width: 50, alignItems: 'flex-end' },
  headSub: {
    color: semantic.text.faint,
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 13,
  },
  // Mock `.prow`: 52 tall, hairline bottom, the same fixed columns.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: tokens.colors.borderMuted,
  },
  // Mock `.prow .st`: the 16px star centred in the lead 36 column.
  starSlot: { width: 36, alignItems: 'flex-start' },
  star: { width: 16, height: 16, justifyContent: 'center', alignItems: 'center' },
  // Mock `.prow .nm`: name 15 bold, the fee/bin line mono 11 faint under.
  lead: { flex: 1, minWidth: 0, paddingLeft: 4, marginRight: 8 },
  title: {
    color: semantic.text.primary,
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  feeBin: {
    color: semantic.text.faint,
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  // Mock `.prow .n`: mono 600 12 right-aligned; `.n.k` keeps the primary
  // tone while the dim cells (Vol, TVL) read dim.
  cell: {
    width: 50,
    color: semantic.text.primary,
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  cellDim: { color: semantic.text.dim },
  pressed: { opacity: 0.82 },
});
