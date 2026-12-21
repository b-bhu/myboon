import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { semantic, tokens } from '@/theme';
import { useInteractionHaptics } from '../haptics';

export type StretchShortcut = { label: string; value: number };
export function normalizeSliderValue(value: number, min: number, max: number, step: number): number {
  'worklet';
  if (
    !Number.isFinite(value) ||
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    !Number.isFinite(step) ||
    max <= min ||
    step <= 0
  )
    return min;
  const clamped = Math.max(min, Math.min(max, value));
  return Math.max(min, Math.min(max, min + Math.round((clamped - min) / step) * step));
}
export type StretchSliderProps = {
  min: number;
  max: number;
  step: number;
  value: number;
  formatLabel?: (value: number) => string;
  shortcuts?: readonly StretchShortcut[];
  disabled?: boolean;
  onStart?: () => void;
  onChange: (value: number) => void;
  onEnd?: (value: number) => void;
  onCancel?: () => void;
  trailingDecoration?: React.ReactNode;
};
export default function StretchSlider({
  min,
  max,
  step,
  value,
  formatLabel = (v) => `${v}%`,
  shortcuts = [],
  disabled = false,
  onStart,
  onChange,
  onEnd,
  onCancel,
  trailingDecoration,
}: StretchSliderProps) {
  const [width, setWidth] = useState(0);
  const travel = Math.max(0, width - 30);
  const current = normalizeSliderValue(value, min, max, step);
  const progress = useSharedValue(max > min ? (current - min) / (max - min) : 0);
  const claimed = useSharedValue(false);
  const haptics = useInteractionHaptics(!disabled);
  useEffect(() => {
    progress.value = max > min ? (current - min) / (max - min) : 0;
  }, [current, max, min, progress]);
  const sendChange = useCallback(
    (next: number) => {
      onChange(next);
      haptics.threshold(String(next));
    },
    [onChange, haptics],
  );
  const adjust = useCallback(
    (next: number) => {
      const normalized = normalizeSliderValue(next, min, max, step);
      if (normalized === current || disabled) return;
      onStart?.();
      progress.value = withTiming(max > min ? (normalized - min) / (max - min) : 0);
      sendChange(normalized);
      onEnd?.(normalized);
    },
    [current, disabled, max, min, onEnd, onStart, progress, sendChange, step],
  );
  const pan = Gesture.Pan()
    .enabled(!disabled)
    .activeOffsetX([-6, 6])
    .failOffsetY([-8, 8])
    .onStart(() => {
      claimed.value = true;
      runOnJS(haptics.reset)();
      if (onStart) runOnJS(onStart)();
    })
    .onUpdate((event) => {
      if (travel && max > min) {
        const ratio = Math.max(0, Math.min(1, (event.x - 15) / travel));
        const next = normalizeSliderValue(min + ratio * (max - min), min, max, step);
        progress.value = ratio;
        runOnJS(sendChange)(next);
      }
    })
    .onEnd((_event, success) => {
      if (success) {
        const next = normalizeSliderValue(min + progress.value * (max - min), min, max, step);
        claimed.value = false;
        if (onEnd) runOnJS(onEnd)(next);
      }
    })
    .onFinalize((_event, success) => {
      if (claimed.value) {
        claimed.value = false;
        if (!success) {
          progress.value = withTiming(max > min ? (current - min) / (max - min) : 0);
          runOnJS(haptics.reset)();
          if (onCancel) runOnJS(onCancel)();
        }
      }
    });
  const tap = Gesture.Tap()
    .enabled(!disabled)
    .onEnd((event) => {
      runOnJS(haptics.reset)();
      if (onStart) runOnJS(onStart)();
      if (travel && max > min) {
        const ratio = Math.max(0, Math.min(1, (event.x - 15) / travel));
        const next = normalizeSliderValue(min + ratio * (max - min), min, max, step);
        progress.value = withTiming(ratio);
        runOnJS(sendChange)(next);
        if (onEnd) runOnJS(onEnd)(next);
      }
    });
  const gesture = Gesture.Race(pan, tap);
  const animated = useAnimatedStyle(() => ({ width: `${Math.max(0, Math.min(1, progress.value)) * 100}%` }));
  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: travel * Math.max(0, Math.min(1, progress.value)) }],
  }));
  const accessibilityActions = [
    { name: 'increment', label: 'Increase' },
    { name: 'decrement', label: 'Decrease' },
  ];
  const onAccessibilityAction = (event: { nativeEvent: { actionName: string } }) =>
    adjust(event.nativeEvent.actionName === 'increment' ? current + step : current - step);
  const onLayout = (event: { nativeEvent: { layout: { width: number } } }) =>
    setWidth(event.nativeEvent.layout.width);
  return (
    <View style={styles.root}>
      <View style={styles.shortcutRow}>
        {shortcuts.map((shortcut) => (
          <Pressable
            key={shortcut.label}
            accessibilityRole="button"
            disabled={disabled}
            onPress={() => {
              haptics.reset();
              adjust(shortcut.value);
            }}
          >
            <Text style={[styles.shortcut, disabled && styles.disabled]}>{shortcut.label}</Text>
          </Pressable>
        ))}
      </View>
      <GestureDetector gesture={gesture}>
        <View
          onLayout={onLayout}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Value"
          accessibilityValue={{ min, max, now: current, text: formatLabel(current) }}
          accessibilityActions={accessibilityActions}
          onAccessibilityAction={onAccessibilityAction}
          style={[styles.track, disabled && styles.disabled]}
        >
          <Animated.View style={[styles.fill, animated]} />
          <Animated.View pointerEvents="none" style={[styles.thumb, thumbStyle]} />
          {trailingDecoration ? (
            <View pointerEvents="none" style={styles.decoration}>
              {trailingDecoration}
            </View>
          ) : null}
        </View>
      </GestureDetector>
      <Text style={styles.value}>{formatLabel(current)}</Text>
    </View>
  );
}
const styles = StyleSheet.create({
  root: { gap: tokens.spacing.sm },
  shortcutRow: { flexDirection: 'row', justifyContent: 'space-between', gap: tokens.spacing.sm },
  shortcut: { color: semantic.text.dim, fontSize: tokens.fontSize.sm },
  track: {
    height: 46,
    justifyContent: 'center',
    borderRadius: tokens.radius.full,
    backgroundColor: semantic.background.surface,
    overflow: 'hidden',
  },
  fill: {
    position: 'absolute',
    left: 0,
    height: 46,
    borderRadius: tokens.radius.full,
    backgroundColor: semantic.text.accent,
  },
  thumb: {
    position: 'absolute',
    left: 0,
    width: 30,
    height: 30,
    borderRadius: tokens.radius.full,
    backgroundColor: semantic.text.accent,
  },
  decoration: { position: 'absolute', right: 0, top: 0, bottom: 0, overflow: 'hidden' },
  value: { color: semantic.text.primary },
  disabled: { opacity: 0.45 },
});
