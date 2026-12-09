/**
 * MeteoraFilterSheet — the Pools screen's filter sheet (#1092), drawn from
 * the mock's frame `Pools > filters` (#pools-filters,
 * docs/design/meteora.mock.html, commit acc49182):
 *
 * - title row "Filters" with the Reset link on the right;
 * - Minimum liquidity (label's side note "TVL"): the mock's chip row
 *   $10k / $50k / $100k / All sizes — the $100k default chosen out of the
 *   box, "All sizes" removes the floor;
 * - Fee tier ("pick any"): one or more tiers, chosen among the tiers
 *   present among the pools the list carried (e.g. 0.01%, 0.04%, 0.1%);
 * - Only pools with farm rewards: the switch;
 * - the main button says how many pools will show ("Show N pools" with the
 *   API's count, "Show pools" when the count is not available);
 * - Reset returns the default state ($100k, every tier, every pool).
 *
 * Presentational: it never fetches. The sheet holds the sheet-open draft
 * (a choice made here only becomes the screen's filter state through
 * onApply, and the badge stays with the applied state); every draft change
 * goes back through onDraftChange so the screen can ask the API for the
 * matching count. Chips live only inside this sheet — the list screen
 * carries no loose chips (the mock's decided note).
 */

import { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import { DiscoveryBottomSheet } from '@/features/discovery/DiscoveryBottomSheet';
import {
  meteoraDefaultFilters,
  METEORA_LIQUIDITY_CHOICES,
  type MeteoraFilters,
  type MeteoraLiquidityChoice,
} from '@/features/meteora/meteora.filters';
import { METEORA_COLORS, METEORA_TINTS } from '@/features/meteora/meteora.theme';
import { formatCount, formatFee } from '@/lib/format';

// #1108: the shell's default backdrop is a flex:1 view stacked above the
// sheet (min-height = window height), which pushed this sheet below the
// visible area — the modal opened as a blank dimmed page. As on Polymarket
// (and the old Meteora sort sheet), the two styles below put the dimmed
// backdrop absolutely positioned behind a bottom-anchored root.

export interface MeteoraFilterSheetProps {
  visible: boolean;
  onClose: () => void;
  /** The applied filter state — re-seeds the sheet's draft on every open. */
  filters: MeteoraFilters;
  /** The fee tiers present among the loaded pools, ascending (the chips). */
  tiers: readonly string[];
  /** Matching pools for the draft, from the API's total; null → "Show pools". */
  matchingCount: number | null;
  /** Every draft change, so the screen can keep the count fresh. */
  onDraftChange: (draft: MeteoraFilters) => void;
  /** Show pools: commits the draft and closes the sheet. */
  onApply: (draft: MeteoraFilters) => void;
}

export function MeteoraFilterSheet({
  visible,
  onClose,
  filters,
  tiers,
  matchingCount,
  onDraftChange,
  onApply,
}: MeteoraFilterSheetProps) {
  const [draft, setDraft] = useState<MeteoraFilters>(() => meteoraDefaultFilters());

  // Opening re-seeds the draft from the applied state and gives the screen
  // the first count request for it.
  useEffect(() => {
    if (visible) {
      setDraft({ ...filters, feeTiers: [...filters.feeTiers] });
      onDraftChange(filters);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const change = (next: MeteoraFilters) => {
    setDraft(next);
    onDraftChange(next);
  };

  const chooseFloor = (choice: MeteoraLiquidityChoice) => {
    change({ ...draft, minTvlUsd: choice.floor });
  };

  const toggleTier = (tier: string) => {
    const selected = draft.feeTiers.includes(tier);
    const feeTiers = selected
      ? draft.feeTiers.filter((value) => value !== tier)
      : [...draft.feeTiers, tier];
    change({ ...draft, feeTiers });
  };

  const toggleFarm = (farmOnly: boolean) => {
    change({ ...draft, farmOnly });
  };

  const reset = () => {
    const defaults = meteoraDefaultFilters();
    // Reset restores the default state as a real apply: the list and the
    // button badge follow while the sheet stays open. change() (not
    // setDraft) so onDraftChange reports the defaults and the screen's
    // count effect re-runs — the button reflects the default state.
    change(defaults);
    onApply(defaults);
  };

  const apply = () => {
    onApply(draft);
    onClose();
  };

  const { height } = useWindowDimensions();
  const buttonLabel =
    matchingCount != null ? `Show ${formatCount(matchingCount)} pools` : 'Show pools';

  return (
    <DiscoveryBottomSheet
      visible={visible}
      onClose={onClose}
      title="Filters"
      statusBarTranslucent
      padBottomToSafeArea
      rootStyle={styles.sheetRoot}
      backdropStyle={styles.sheetBackdrop}
      sheetStyle={styles.sheet}
      grabberStyle={styles.grabber}
      titleRowStyle={styles.titleRow}
      titleStyle={styles.title}
      closeButton={
        <Pressable onPress={reset} accessibilityRole="button" accessibilityLabel="Reset filters" hitSlop={8}>
          <Text style={styles.resetLink}>Reset</Text>
        </Pressable>
      }
    >
      <ScrollView style={{ maxHeight: height * 0.6 }} showsVerticalScrollIndicator={false}>
        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionLabel}>Minimum liquidity</Text>
            <Text style={styles.sectionNote}>TVL</Text>
          </View>
          <View style={styles.chipRow}>
            {METEORA_LIQUIDITY_CHOICES.map((choice) => {
              const selected = draft.minTvlUsd === choice.floor;
              return (
                <Pressable
                  key={choice.label}
                  onPress={() => chooseFloor(choice)}
                  accessibilityRole="button"
                  accessibilityLabel={`Minimum liquidity ${choice.floor === null ? 'all sizes' : choice.label}`}
                  accessibilityState={{ selected }}
                  style={({ pressed }) => [styles.chip, selected && styles.chipOn, pressed && styles.pressed]}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextOn]} numberOfLines={1}>
                    {choice.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionLabel}>Fee tier</Text>
            <Text style={styles.sectionNote}>pick any</Text>
          </View>
          <View style={[styles.chipRow, styles.chipRowWrap]}>
            {tiers.map((tier) => {
              const selected = draft.feeTiers.includes(tier);
              return (
                <Pressable
                  key={tier}
                  onPress={() => toggleTier(tier)}
                  accessibilityRole="button"
                  accessibilityLabel={`Fee tier ${formatFee(tier)}`}
                  accessibilityState={{ selected }}
                  style={({ pressed }) => [
                    styles.chip,
                    styles.chipTier,
                    selected && styles.chipOn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextOn]} numberOfLines={1}>
                    {formatFee(tier)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={[styles.section, styles.sectionLast]}>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionLabel}>Only pools with farm rewards</Text>
            <Switch
              value={draft.farmOnly}
              onValueChange={toggleFarm}
              trackColor={{ false: METEORA_COLORS.surfaceLift, true: METEORA_COLORS.primary }}
              thumbColor={METEORA_COLORS.text}
              style={styles.farmSwitch}
            />
          </View>
        </View>

        <Pressable
          onPress={apply}
          accessibilityRole="button"
          accessibilityLabel={buttonLabel}
          style={({ pressed }) => [styles.applyButton, pressed && styles.pressed]}
        >
          <Text style={styles.applyButtonText}>{buttonLabel}</Text>
        </Pressable>
      </ScrollView>
    </DiscoveryBottomSheet>
  );
}

const styles = StyleSheet.create({
  // #1108: the backdrop is absolutely positioned behind the sheet and the
  // root anchors the content to the bottom, so the shell's stacked default
  // backdrop cannot push this sheet below the screen.
  sheetRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheetBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: METEORA_TINTS.backdrop,
  },

  // The mock's .sheet: 12px top corners over the list, card surface.
  sheet: {
    backgroundColor: METEORA_COLORS.surface,
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
    borderTopWidth: 1,
    borderTopColor: METEORA_COLORS.border,
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: 4,
    backgroundColor: METEORA_COLORS.border,
    alignSelf: 'center',
    marginBottom: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 32,
    marginBottom: 4,
  },
  title: {
    color: METEORA_COLORS.text,
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
  },
  resetLink: {
    color: METEORA_COLORS.accent,
    fontSize: 12,
    fontWeight: '600',
  },

  // The mock's .fsec rows: label + side note, then the row's chips.
  section: {
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: METEORA_COLORS.border,
  },
  sectionLast: {
    borderBottomWidth: 0,
  },
  sectionHead: {
    minHeight: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionLabel: {
    color: METEORA_COLORS.text,
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1,
  },
  sectionNote: {
    color: METEORA_COLORS.textFaint,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '400',
    marginLeft: 8,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 4,
    marginTop: 4,
  },
  chipRowWrap: {
    flexWrap: 'wrap',
  },
  pressed: {
    opacity: 0.68,
  },

  // The mock's .chip: 40px, hairline outline, mono 12; .chip.on is the
  // app's blue selection.
  chip: {
    flex: 1,
    minHeight: 40,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    borderRadius: 6,
    paddingHorizontal: 2,
  },
  chipTier: {
    flex: 0,
    flexBasis: '31%',
    flexGrow: 1,
  },
  chipOn: {
    backgroundColor: METEORA_TINTS.selected,
    borderColor: METEORA_TINTS.selectedBorder,
  },
  chipText: {
    color: METEORA_COLORS.textDim,
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextOn: {
    color: METEORA_COLORS.text,
  },
  farmSwitch: {
    transform: [{ scale: 0.8 }],
  },

  // The mock's .btn: 48px, gold outline, gold text.
  applyButton: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: METEORA_COLORS.accent,
    borderRadius: 6,
    marginTop: 8,
    marginBottom: 8,
  },
  applyButtonText: {
    color: METEORA_COLORS.accent,
    fontSize: 15,
    fontWeight: '600',
  },
});
