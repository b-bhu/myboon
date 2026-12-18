/**
 * MeteoraPoolsHeader — the Pools screen's top block (#1090/#1091), drawn
 * from the mock's frames `Pools > list` (#pools-list) and `Pools > window
 * dropdown` (#pools-window-dropdown) (docs/design/meteora.mock.html, commit
 * acc49182):
 *
 * - the header bar: back button on the left, nothing in the middle, the
 *   AppProfileButton on the right (AppProfileButton's shared look and its
 *   connected-state border are untouched — the badge is an overlay here);
 * - row 1: the three segments (8 of 12 columns, the app's blue selection)
 *   with the window control and the filter button beside them. The window
 *   control (#1091) opens the window popover anchored under its
 *   button (its width fitted to the content, #1109): the offered windows
 *   in mock order with the chosen one marked
 *   and the one help line; the list stays visible behind it. The filter
 *   button (#1092) opens the filter sheet and carries the count badge of
 *   non-default filters, none at the default;
 * - row 2: the search field, full width (DiscoverySearchField, 300 ms
 *   debounce stays in MeteoraPoolsScreen).
 *
 * Presentational: it renders state and callbacks the screen owns and never
 * fetches. The popover's open/close is local UI state; the CHOSEN window is
 * the screen's (`window`), and choosing one goes through onWindowChoose.
 * The open-position count is the badge's only data, from
 * useMeteoraPositionCount (null = unreadable → no badge).
 */

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useCallback, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { View as ViewRef } from 'react-native';

import { AppProfileButton } from '@/components/AppProfileButton';
import { DiscoverySearchField } from '@/features/discovery/DiscoverySearchField';
import {
  type MeteoraSegmentId,
  METEORA_SEGMENTS,
} from '@/features/meteora/meteora.segments';
import {
  METEORA_WINDOW_HELP,
  METEORA_WINDOW_POPOVER_WIDTH,
  METEORA_WINDOWS,
} from '@/features/meteora/meteora.window';
import { METEORA_COLORS, METEORA_TINTS } from '@/features/meteora/meteora.theme';

import type { MeteoraWindow } from '@myboon/shared/meteora';

export interface MeteoraPoolsHeaderProps {
  onBack: () => void;
  /** Drives the profile icon's connected-state border (the shared look). */
  connected: boolean;
  /** Open Meteora positions; null = unreadable, 0 = none — both show no badge. */
  positionCount: number | null;
  /** Opens the Wallet's Meteora view (the `openApp=meteora` flow, #866). */
  onOpenProfile: () => void;
  segment: string;
  onSegmentPress: (id: MeteoraSegmentId) => void;
  /** The chosen reading window (#1091) — the control's label and the chosen popover row. */
  window: MeteoraWindow;
  /** Choosing a window in the popover; the screen re-sorts and remaps the rows. */
  onWindowChoose: (window: MeteoraWindow) => void;
  searchText: string;
  onSearchTextChange: (value: string) => void;
  /**
   * #1092: how many filters deviate from the default (meteoraFilterCount).
   * 0 — including the whole default state — shows no badge on the filter
   * button; no active filter is ever a loose chip on this screen.
   */
  filterCount: number;
  /** Opens the filter sheet (#1092): the mock's bottom sheet over the list. */
  onFilterPress: () => void;
}

export function MeteoraPoolsHeader({
  onBack,
  connected,
  positionCount,
  onOpenProfile,
  segment,
  onSegmentPress,
  window,
  onWindowChoose,
  searchText,
  onSearchTextChange,
  filterCount,
  onFilterPress,
}: MeteoraPoolsHeaderProps) {
  const count = positionCount != null && positionCount > 0 ? positionCount : null;
  // The same wording the mock's profile button carries ("Meteora profile, N
  // open positions"); with no readable count the label stays plain.
  const profileLabel = count != null ? `Meteora profile, ${count} open positions` : 'Meteora profile';

  const { width: windowWidth } = useWindowDimensions();
  const windowControlRef = useRef<ViewRef>(null);
  // Local only — opening the popover is pure UI; the chosen window lives in
  // the screen, where the fetch, the sort and the row mapping read it.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerAnchor, setPickerAnchor] = useState<{ top: number; right: number } | null>(null);

  const openPicker = useCallback(() => {
    // Anchor under the button, mock-style ("popover anchored under its
    // button"): right edge aligned with the control, 4px below it.
    windowControlRef.current?.measureInWindow((x, y, width, height) => {
      setPickerAnchor({ top: y + height + 4, right: windowWidth - x - width });
      setPickerOpen(true);
    });
  }, [windowWidth]);

  const closePicker = useCallback(() => setPickerOpen(false), []);

  const chooseWindow = useCallback(
    (next: MeteoraWindow) => {
      setPickerOpen(false);
      onWindowChoose(next);
    },
    [onWindowChoose],
  );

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

        <Text style={{ color: METEORA_COLORS.text, fontSize: 18, fontWeight: '700' }}>Meteora</Text>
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
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Window control (#1091): shows the chosen window; tap opens the popover. */}
        <Pressable
          ref={windowControlRef}
          onPress={openPicker}
          accessibilityRole="button"
          accessibilityLabel="Reading window"
          accessibilityState={{ expanded: pickerOpen }}
          style={({ pressed }) => [styles.windowControl, pressed && styles.pressed]}
        >
          <Text style={styles.windowText}>{window}</Text>
          <MaterialIcons name="expand-more" size={14} color={METEORA_COLORS.text} />
        </Pressable>

        {/* Filter button (#1092): opens the mock's filter sheet. The badge
            counts non-default filters — none at the default state, and the
            open filters never render as loose chips on this screen. */}
        <Pressable
          onPress={onFilterPress}
          accessibilityRole="button"
          accessibilityLabel="Filters"
          accessibilityHint="Minimum liquidity, fee tier and farm-only"
          accessibilityState={{ expanded: false }}
          style={({ pressed }) => [styles.filterButton, pressed && styles.pressed]}
        >
          <MaterialIcons name="filter-alt" size={18} color={METEORA_COLORS.text} />
          {filterCount > 0 ? (
            <View pointerEvents="none" style={styles.filterBadge}>
              <Text style={styles.filterBadgeText} numberOfLines={1}>
                {filterCount}
              </Text>
            </View>
          ) : null}
        </Pressable>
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

      {/* The mock's `.pop`: a transparent full-screen Modal keeps the list
          visible behind the popover and closes it on a tap outside. The
          popover fits its content width (METEORA_WINDOW_POPOVER_WIDTH),
          40px rows, chosen window marked. */}
      <Modal
        transparent
        visible={pickerOpen}
        animationType="none"
        statusBarTranslucent
        onRequestClose={closePicker}
      >
        <Pressable
          onPress={closePicker}
          accessibilityRole="button"
          accessibilityLabel="Close window options"
          style={styles.popoverBackdrop}
        />
        {pickerAnchor ? (
          <View style={[styles.windowPopover, { top: pickerAnchor.top, right: pickerAnchor.right }]}>
            {METEORA_WINDOWS.map((option) => {
              const selected = option === window;
              return (
                <Pressable
                  key={option}
                  onPress={() => chooseWindow(option)}
                  accessibilityRole="button"
                  accessibilityLabel={`Use the ${option} window`}
                  accessibilityState={{ selected }}
                  style={({ pressed }) => [
                    styles.windowOption,
                    selected && styles.windowOptionOn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.windowOptionLabel, selected && styles.windowOptionLabelOn]}>
                    {option}
                  </Text>
                </Pressable>
              );
            })}
            <Text style={styles.windowHelp}>{METEORA_WINDOW_HELP}</Text>
          </View>
        ) : null}
      </Modal>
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
  // The count badge of non-default filters (#pools-filters): the mock's
  // .bdg over the icon's top-right corner — the profile badge's overlay.
  filterBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: METEORA_COLORS.text,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBadgeText: {
    color: METEORA_COLORS.onAccent,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 16,
    textAlign: 'center',
  },

  // Window popover (mock `.pop`, #pools-window-dropdown)
  popoverBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  windowPopover: {
    position: 'absolute',
    width: METEORA_WINDOW_POPOVER_WIDTH,
    backgroundColor: METEORA_COLORS.surface,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    borderRadius: 8,
    padding: 4,
  },
  windowOption: {
    width: '100%',
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 4,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  windowOptionOn: {
    backgroundColor: METEORA_TINTS.selected,
    borderColor: METEORA_TINTS.selectedBorder,
  },
  windowOptionLabel: {
    color: METEORA_COLORS.textDim,
    fontFamily: 'monospace',
    fontSize: 14,
    fontWeight: '600',
  },
  windowOptionLabelOn: {
    color: METEORA_COLORS.text,
  },
  windowHelp: {
    color: METEORA_COLORS.textFaint,
    fontSize: 11,
    lineHeight: 15,
    paddingLeft: 12,
    paddingRight: 12,
    paddingTop: 4,
    paddingBottom: 8,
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
