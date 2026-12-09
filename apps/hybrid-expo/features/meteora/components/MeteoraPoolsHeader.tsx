/**
 * MeteoraPoolsHeader — the Pools screen's top block (#1090), drawn from the
 * mock's frames `Pools > list` (#pools-list) and `Pools > top fees segment`
 * (docs/design/meteora.mock.html, commit acc49182):
 *
 * - the header bar: back button on the left, nothing in the middle, the
 *   AppProfileButton on the right (AppProfileButton's shared look and its
 *   connected-state border are untouched — the badge is an overlay here);
 * - row 1: the three segments (8 of 12 columns, the app's blue selection)
 *   with the window control ("24h") and the filter button beside them —
 *   both inert in this unit (their behavior is #1091 and #1092);
 * - row 2: the search field, full width (DiscoverySearchField, 300 ms
 *   debounce stays in MeteoraPoolsScreen).
 *
 * Presentational: it renders state and callbacks the screen owns and never
 * fetches. The open-position count is the badge's only data, from
 * useMeteoraPositionCount (null = unreadable → no badge).
 */

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppProfileButton } from '@/components/AppProfileButton';
import { DiscoverySearchField } from '@/features/discovery/DiscoverySearchField';
import { meteoraSegment, METEORA_SEGMENTS } from '@/features/meteora/meteora.segments';
import { METEORA_COLORS, METEORA_TINTS } from '@/features/meteora/meteora.theme';

export interface MeteoraPoolsHeaderProps {
  onBack: () => void;
  /** Drives the profile icon's connected-state border (the shared look). */
  connected: boolean;
  /** Open Meteora positions; null = unreadable, 0 = none — both show no badge. */
  positionCount: number | null;
  /** Opens the Wallet's Meteora view (the `openApp=meteora` flow, #866). */
  onOpenProfile: () => void;
  segment: string;
  onSegmentPress: (id: 'earning' | 'topFees' | 'favorites') => void;
  searchText: string;
  onSearchTextChange: (value: string) => void;
}

export function MeteoraPoolsHeader({
  onBack,
  connected,
  positionCount,
  onOpenProfile,
  segment,
  onSegmentPress,
  searchText,
  onSearchTextChange,
}: MeteoraPoolsHeaderProps) {
  const count = positionCount != null && positionCount > 0 ? positionCount : null;
  // The same wording the mock's profile button carries ("Meteora profile, N
  // open positions"); with no readable count the label stays plain.
  const profileLabel = count != null ? `Meteora profile, ${count} open positions` : 'Meteora profile';

  return (
    <View>
      <View style={styles.headerBar}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          hitSlop={8}
          style={({ pressed }) => [styles.headerBack, pressed && styles.pressed]}
        >
          <MaterialIcons name="arrow-back" size={19} color={METEORA_COLORS.text} />
        </Pressable>

        <View style={styles.headerProfile}>
          <AppProfileButton
            onPress={onOpenProfile}
            connected={connected}
            label={profileLabel}
            hint="Opens your Meteora positions in the Wallet"
          />
          {count != null ? (
            // Overlay badge, the mock's `bdg`: ink pill over the icon's
            // top-right corner. pointerEvents none — the icon stays the tap target.
            <View pointerEvents="none" style={styles.profileBadge}>
              <Text style={styles.profileBadgeText} numberOfLines={1}>
                {count}
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      <View style={styles.row1}>
        <View style={styles.segmentGroup}>
          {METEORA_SEGMENTS.map((option) => {
            const selected = option.id === segment;
            return (
              <Pressable
                key={option.id}
                onPress={() => onSegmentPress(option.id)}
                accessibilityRole="button"
                accessibilityLabel={`${option.label} pools`}
                accessibilityState={{ selected }}
                style={({ pressed }) => [
                  styles.segment,
                  selected && styles.segmentOn,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.segmentLabel, selected && styles.segmentLabelOn]}
                >
                  {meteoraSegment(option.id).label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Window control — shows the default window only; the dropdown is #1091. */}
        <View style={styles.windowControl}>
          <Text style={styles.windowText}>24h</Text>
          <MaterialIcons name="expand-more" size={14} color={METEORA_COLORS.text} />
        </View>

        {/* Filter button — inert placeholder; the filter sheet is #1092. */}
        <View style={styles.filterButton}>
          <MaterialIcons name="filter-alt" size={18} color={METEORA_COLORS.text} />
        </View>
      </View>

      <View style={styles.row2}>
        <View style={styles.searchBar}>
          <DiscoverySearchField
            value={searchText}
            onChangeText={onSearchTextChange}
            placeholder="Search pools or tokens"
            placeholderTextColor={METEORA_COLORS.textFaint}
            autoCapitalize="characters"
            autoCorrect={false}
            style={styles.searchInput}
            accessibilityLabel="Search Meteora pools"
            icon={{ size: 18, color: METEORA_COLORS.textDim }}
            clear={{
              onPress: () => onSearchTextChange(''),
              icon: { name: 'close', size: 17, color: METEORA_COLORS.textDim },
              accessibilityLabel: 'Clear pool search',
            }}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Header bar: back left, profile right, nothing in the middle
  headerBar: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  headerBack: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 15,
    backgroundColor: METEORA_COLORS.surfaceRaised,
  },
  headerProfile: {
    width: 44,
    height: 44,
  },
  profileBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: METEORA_COLORS.text,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileBadgeText: {
    color: METEORA_COLORS.onAccent,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 16,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.68,
  },

  // Row 1: segments (8 of 12 columns) + window + filter
  row1: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingBottom: 4,
  },
  segmentGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    gap: 2,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    borderRadius: 6,
    backgroundColor: 'transparent',
    padding: 2,
    height: 40,
  },
  segment: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 4,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  segmentOn: {
    backgroundColor: METEORA_TINTS.selected,
    borderColor: METEORA_TINTS.selectedBorder,
  },
  segmentLabel: {
    color: METEORA_COLORS.textDim,
    fontSize: 12,
    fontWeight: '600',
  },
  segmentLabelOn: {
    color: METEORA_COLORS.text,
  },
  windowControl: {
    width: 68,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    borderRadius: 6,
  },
  windowText: {
    color: METEORA_COLORS.text,
    fontFamily: 'monospace',
    fontSize: 14,
    fontWeight: '600',
  },
  filterButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    borderRadius: 6,
  },

  // Row 2: the search field, full width (the mock's .search: 40px, radius 8)
  row2: {
    paddingHorizontal: 12,
    paddingTop: 4,
    paddingBottom: 4,
  },
  searchBar: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    backgroundColor: METEORA_COLORS.surface,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    color: METEORA_COLORS.text,
    fontSize: 14,
    paddingVertical: 0,
  },
});
