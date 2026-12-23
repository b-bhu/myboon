import {
  IconChartCandle,
  IconChartLine,
  IconCheck,
  IconChevronDown,
} from '@tabler/icons-react-native';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

import { marketChartTheme } from '@/features/charts/market-chart.theme';
import type { MarketChartMode } from '@/features/charts/market-chart.types';

export interface MarketChartTimeframeOption {
  readonly key: string;
  readonly label: string;
}

export interface MarketChartToolbarProps {
  readonly compact?: boolean;
  /** Left side: the price, big. Leave out where the screen already shows one. */
  readonly price?: string | React.ReactElement;
  /** Candle interval dropdown; leave out when the screen drives the interval itself. */
  readonly timeframes?: readonly MarketChartTimeframeOption[];
  readonly timeframeKey?: string;
  readonly onTimeframeChange?: (key: string) => void;
  readonly mode: MarketChartMode;
  readonly onModeChange: (mode: MarketChartMode) => void;
  /** Venue controls placed before the dropdown (Phoenix: stories, history retry). */
  readonly extraControls?: ReactNode;
}

/**
 * The chart's toolbar: the price on the left, then (right) any venue controls,
 * the candle interval dropdown and the candles/line switch. Dumb: it keeps no
 * data and fetches nothing.
 */
export function MarketChartToolbar({
  compact = false,
  price,
  timeframes,
  timeframeKey,
  onTimeframeChange,
  mode,
  onModeChange,
  extraControls,
}: MarketChartToolbarProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [menuOpen, setMenuOpen] = useState(false);
  const [anchor, setAnchor] = useState({ x: 0, y: 0 });
  const anchorRef = useRef<View | null>(null);
  const options = timeframes ?? [];
  const selected = options.find((option) => option.key === timeframeKey) ?? options[0];

  const openMenu = useCallback(() => {
    // Android's window measure leaves out the status bar, but the translucent modal starts above it.
    const statusBarOffset = Platform.OS === 'android' ? StatusBar.currentHeight ?? 0 : 0;
    anchorRef.current?.measureInWindow((x, measuredY, width, height) => {
      const { menuWidth, menuRowHeight, menuOffset, toolbarInset } = marketChartTheme.metrics;
      const y = measuredY + statusBarOffset;
      setAnchor({
        x: Math.max(toolbarInset, Math.min(x + width - menuWidth, windowWidth - toolbarInset - menuWidth)),
        y: Math.max(
          toolbarInset,
          Math.min(y + height + menuOffset, windowHeight - toolbarInset - options.length * menuRowHeight),
        ),
      });
      setMenuOpen(true);
    });
  }, [options.length, windowHeight, windowWidth]);

  const choose = useCallback((key: string) => {
    setMenuOpen(false);
    if (key !== timeframeKey) onTimeframeChange?.(key);
  }, [onTimeframeChange, timeframeKey]);

  return (
    <View style={[styles.toolbar, compact && styles.compact]}>
      {typeof price === 'string' ? (
        <Text
          style={styles.price}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          selectable
          accessibilityLabel={`Price ${price}`}
        >
          {price}
        </Text>
      ) : price ?? (
        <View style={styles.priceSpacer} />
      )}

      <View style={[styles.controls, compact && { gap: 6 }]}>
        {extraControls}

        {selected ? (
          <View ref={anchorRef} collapsable={false}>
            <Pressable
              style={({ pressed }) => [styles.timeframeButton, compact && styles.smallInterval, pressed && styles.pressed]}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={`Candle interval, ${selected.label}`}
              accessibilityHint="Opens candle interval options"
              accessibilityState={{ expanded: menuOpen }}
              onPress={openMenu}
            >
              <Text style={styles.timeframeLabel}>{selected.label}</Text>
              <IconChevronDown size={16} strokeWidth={2} color={marketChartTheme.colors.secondaryText} />
            </Pressable>
          </View>
        ) : null}

        <View style={[styles.modeToggle, compact && { width: 76 }]} accessibilityRole="radiogroup" accessibilityLabel="Chart type">
          <ModeButton mode="candles" selected={mode === 'candles'} label="Candlestick chart" onPress={onModeChange} />
          <View style={styles.modeDivider} />
          <ModeButton mode="line" selected={mode === 'line'} label="Line chart" onPress={onModeChange} />
        </View>
      </View>

      {selected ? (
        <Modal
          visible={menuOpen}
          transparent
          animationType="fade"
          presentationStyle="overFullScreen"
          statusBarTranslucent
          onRequestClose={() => setMenuOpen(false)}
        >
          <View style={styles.menuLayer} accessibilityViewIsModal>
            <Pressable
              style={StyleSheet.absoluteFill}
              accessibilityRole="button"
              accessibilityLabel="Close candle interval menu"
              onPress={() => setMenuOpen(false)}
            />
            <View style={[styles.menu, { left: anchor.x, top: anchor.y }]}>
              {options.map((option) => {
                const isSelected = option.key === selected.key;
                return (
                  <Pressable
                    key={option.key}
                    style={({ pressed }) => [
                      styles.menuRow,
                      isSelected && styles.menuRowSelected,
                      pressed && styles.menuRowPressed,
                    ]}
                    accessibilityRole="menuitem"
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => choose(option.key)}
                  >
                    <Text style={[styles.menuLabel, isSelected && styles.menuLabelSelected]}>
                      {option.label}
                    </Text>
                    {isSelected ? (
                      <IconCheck size={17} strokeWidth={2.25} color={marketChartTheme.colors.accent} />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

function ModeButton({
  mode,
  selected,
  label,
  onPress,
}: {
  readonly mode: MarketChartMode;
  readonly selected: boolean;
  readonly label: string;
  readonly onPress: (mode: MarketChartMode) => void;
}) {
  const Icon = mode === 'candles' ? IconChartCandle : IconChartLine;
  return (
    <Pressable
      style={({ pressed }) => [styles.modeButton, selected && styles.modeButtonSelected, pressed && styles.pressed]}
      hitSlop={{ top: 6, bottom: 6 }}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
      aria-checked={selected}
      onPress={() => onPress(mode)}
    >
      <Icon
        size={marketChartTheme.metrics.iconSize}
        strokeWidth={2}
        color={selected ? marketChartTheme.colors.primaryText : marketChartTheme.colors.secondaryText}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  toolbar: {
    height: marketChartTheme.metrics.toolbarHeight + 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: marketChartTheme.metrics.controlGap,
    paddingHorizontal: marketChartTheme.metrics.toolbarInset,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: marketChartTheme.colors.divider,
    backgroundColor: marketChartTheme.colors.toolbar,
  },
  compact: { height: 'auto', minHeight: 56, gap: 6, paddingVertical: 5 },
  smallInterval: { width: 56, paddingHorizontal: 6 },
  price: {
    flex: 1,
    color: marketChartTheme.colors.primaryText,
    fontSize: 24,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  priceSpacer: {
    flex: 1,
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: marketChartTheme.metrics.controlGap,
  },
  timeframeButton: {
    width: marketChartTheme.metrics.timeframeWidth,
    height: marketChartTheme.metrics.controlHeight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: marketChartTheme.colors.border,
    borderRadius: marketChartTheme.metrics.controlRadius,
    backgroundColor: marketChartTheme.colors.control,
    borderCurve: 'continuous',
  },
  timeframeLabel: {
    color: marketChartTheme.colors.primaryText,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  modeToggle: {
    width: marketChartTheme.metrics.modeWidth,
    height: marketChartTheme.metrics.controlHeight,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: marketChartTheme.colors.border,
    borderRadius: marketChartTheme.metrics.controlRadius,
    backgroundColor: marketChartTheme.colors.control,
    borderCurve: 'continuous',
  },
  modeButton: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeButtonSelected: {
    backgroundColor: marketChartTheme.colors.controlSelected,
  },
  modeDivider: {
    width: StyleSheet.hairlineWidth,
    height: '60%',
    backgroundColor: marketChartTheme.colors.border,
  },
  menuLayer: {
    flex: 1,
  },
  menu: {
    position: 'absolute',
    width: marketChartTheme.metrics.menuWidth,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: marketChartTheme.colors.border,
    borderRadius: marketChartTheme.metrics.menuRadius,
    backgroundColor: marketChartTheme.colors.menu,
    borderCurve: 'continuous',
    shadowColor: '#000',
    shadowOpacity: 0.32,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
    elevation: 12,
  },
  menuRow: {
    height: marketChartTheme.metrics.menuRowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
  },
  menuRowSelected: {
    backgroundColor: marketChartTheme.colors.menuSelected,
  },
  menuRowPressed: {
    backgroundColor: marketChartTheme.colors.controlSelected,
  },
  menuLabel: {
    color: marketChartTheme.colors.secondaryText,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  menuLabelSelected: {
    color: marketChartTheme.colors.primaryText,
  },
  pressed: {
    opacity: 0.78,
  },
});
