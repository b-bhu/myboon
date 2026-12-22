import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { semantic, tokens } from '@/theme';

export type SegmentOption = { key: string; label: string; disabled?: boolean };
export type SegmentedControlProps = {
  options: readonly SegmentOption[];
  selectedKey: string;
  onValueChange: (key: string) => void;
  label?: string;
  variant?: 'equal' | 'compact' | 'market';
};

export default function SegmentedControl({
  options,
  selectedKey,
  onValueChange,
  label,
  variant = 'equal',
}: SegmentedControlProps) {
  const reduce = useReducedMotion();
  const [layouts, setLayouts] = useState<Record<string, { x: number; width: number }>>({});
  const selected = options.find((option) => option.key === selectedKey && !option.disabled);
  const x = useSharedValue(0);
  const width = useSharedValue(0);
  const target = selected ? layouts[selected.key] : undefined;
  const targetX = target?.x;
  const targetWidth = target?.width;
  useEffect(() => {
    if (targetX === undefined || targetWidth === undefined) return;
    x.value = reduce ? targetX : withTiming(targetX, { duration: 180 });
    width.value = reduce ? targetWidth : withTiming(targetWidth, { duration: 180 });
  }, [reduce, targetX, targetWidth, x, width]);
  const indicatorStyle = useAnimatedStyle(() => ({
    width: width.value,
    transform: [{ translateX: x.value }],
  }));
  const measure = (key: string) => (event: LayoutChangeEvent) => {
    const { x: left, width: measuredWidth } = event.nativeEvent.layout;
    setLayouts((current) =>
      current[key]?.x === left && current[key]?.width === measuredWidth
        ? current
        : { ...current, [key]: { x: left, width: measuredWidth } },
    );
  };
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={label}
      style={[
        styles.track,
        variant === 'market' ? styles.market : variant === 'equal' ? styles.equal : styles.compact,
      ]}
    >
      {target ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.indicator, variant === 'market' && { backgroundColor: '#063343' }, indicatorStyle]}
        />
      ) : null}
      {options.map((option) => (
        <Pressable
          key={option.key}
          accessibilityRole="tab"
          accessibilityLabel={option.label}
          accessibilityState={{ selected: option.key === selectedKey, disabled: !!option.disabled }}
          disabled={option.disabled}
          onLayout={measure(option.key)}
          onPress={() => {
            if (!option.disabled && option.key !== selectedKey) onValueChange(option.key);
          }}
          style={[
            styles.option,
            variant !== 'compact' && styles.equalOption,
            variant === 'market' && { paddingHorizontal: 0, minHeight: 44 },
          ]}
        >
          <Text
            allowFontScaling
            style={[
              styles.text,
              option.key === selectedKey && styles.selectedText,
              variant === 'market' && { color: option.key === selectedKey ? '#FFD166' : '#9CB8C2' },
              option.disabled && styles.disabled,
            ]}
          >
            {option.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    position: 'relative',
    flexDirection: 'row',
    alignSelf: 'flex-start',
    minHeight: 40,
    padding: 3,
    borderRadius: tokens.radius.full,
    backgroundColor: semantic.background.surface,
  },
  market: { alignSelf: 'stretch', backgroundColor: 'transparent' },
  equal: { alignSelf: 'stretch' },
  compact: { alignSelf: 'flex-start' },
  option: {
    zIndex: 1,
    minHeight: 34,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: tokens.spacing.md,
    borderRadius: tokens.radius.full,
  },
  equalOption: { flex: 1 },
  indicator: {
    position: 'absolute',
    zIndex: 0,
    top: 3,
    bottom: 3,
    left: 3,
    borderRadius: tokens.radius.full,
    backgroundColor: semantic.background.lift,
  },
  text: { color: semantic.text.dim, fontSize: tokens.fontSize.sm, textAlign: 'center' },
  selectedText: { color: semantic.text.primary, fontWeight: '700' },
  disabled: { opacity: 0.45 },
});
