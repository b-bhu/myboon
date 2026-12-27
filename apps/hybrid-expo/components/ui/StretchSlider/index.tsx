import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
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
function swapStep(x: number, travel: number, shortcuts: readonly StretchShortcut[]) {
  'worklet';
  const step = normalizeSliderValue(((x - 76) * 100) / travel, 0, 100, 1);
  return shortcuts.find(({ value }) => Math.abs(value - step) <= 2)?.value ?? step;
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
  integrated?: boolean;
  /** Validate the Wallet Swap editor before applying queued native events. */
  swapSizing?: (dragging: boolean) => boolean;
  /** Hide derived sizing feedback, keeping explicit integrated shortcuts usable. */
  maskValue?: boolean;
  compactLabel?: string;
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
  integrated = false,
  swapSizing,
  maskValue = false,
  compactLabel,
  trailingDecoration,
}: StretchSliderProps) {
  const [width, setWidth] = useState(0);
  const travel = Math.max(0, width - (integrated ? 104 : compactLabel ? 96 : 30));
  const masked = integrated && maskValue;
  const current = integrated
    ? Math.max(min, Math.min(max, masked ? min : value))
    : normalizeSliderValue(value, min, max, step);
  const progress = useSharedValue(max > min ? (current - min) / (max - min) : 0);
  const preset = useSharedValue(-1);
  const startRatio = useSharedValue(0);
  const claimed = useSharedValue(false);
  const haptics = useInteractionHaptics(!disabled);
  useEffect(() => {
    if (masked) {
      preset.value = -1;
      progress.value = 0;
      return;
    }
    if (integrated && claimed.value) return;
    if (integrated && Math.abs(preset.value - current) < 0.02) {
      preset.value = -1;
      return;
    }
    progress.value = max > min ? (current - min) / (max - min) : 0;
  }, [current, max, min, progress, integrated, claimed, preset, masked]);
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
      if ((!integrated && normalized === current) || disabled) return;
      if (swapSizing && !swapSizing(false)) return;
      onStart?.();
      if (integrated) preset.value = normalized;
      progress.value = withTiming(
        max > min ? (normalized - min) / (max - min) : 0,
        integrated
          ? { duration: 250, easing: Easing.bezier(0.22, 1.15, 0.3, 1), reduceMotion: ReduceMotion.System }
          : undefined,
      );
      sendChange(normalized);
      onEnd?.(normalized);
    },
    [integrated, preset, current, disabled, max, min, onEnd, onStart, progress, sendChange, step, swapSizing],
  );
  const swap = !!swapSizing;
  const landmarks = swap && !travel ? [] : shortcuts;
  const lastStep = useRef<number | undefined>(undefined);
  // Check ownership on JS before changing even the private fill or haptics.
  const swapPan = (event: 'start' | 'move' | 'end' | 'cancel', next?: number) => {
    if (disabled || !swapSizing?.(event !== 'start')) return;
    if (event === 'start') {
      lastStep.current = undefined;
      startRatio.value = progress.value;
      haptics.reset();
      onStart?.();
    } else if (event === 'cancel') {
      progress.value = startRatio.value;
      haptics.reset();
      onCancel?.();
    } else {
      if (next !== undefined && lastStep.current !== next) {
        lastStep.current = next;
        progress.value = next / 100;
        sendChange(next);
      }
      if (event === 'end') onEnd?.(next ?? Math.round(progress.value * 100));
    }
  };
  const pan = Gesture.Pan()
    .enabled(!disabled)
    .activeOffsetX(integrated ? [-3, 3] : [-6, 6])
    .failOffsetY([-8, 8])
    .onStart(() => {
      if (swap) return runOnJS(swapPan)('start');
      startRatio.value = progress.value;
      claimed.value = true;
      runOnJS(haptics.reset)();
      if (onStart) runOnJS(onStart)();
    })
    .onUpdate((event) => {
      if (travel && max > min) {
        if (swap) return runOnJS(swapPan)('move', swapStep(event.x, travel, shortcuts));
        let ratio = Math.max(0, Math.min(1, (event.x - (integrated || compactLabel ? 76 : 15)) / travel));
        if (integrated) {
          const stop = Math.round(ratio * 4) / 4;
          if (Math.abs(stop - ratio) <= 0.020001) ratio = stop;
        }
        const next = normalizeSliderValue(min + ratio * (max - min), min, max, step);
        progress.value = integrated ? next / 100 : ratio;
        runOnJS(sendChange)(next);
      }
    })
    .onEnd((event, success) => {
      if (success) {
        if (swap) {
          const next = travel && Number.isFinite(event.x) ? swapStep(event.x, travel, shortcuts) : undefined;
          return runOnJS(swapPan)('end', next);
        }
        const next = normalizeSliderValue(min + progress.value * (max - min), min, max, step);
        claimed.value = false;
        if (onEnd) runOnJS(onEnd)(next);
      }
    })
    .onFinalize((_event, success) => {
      if (swap) {
        if (!success) runOnJS(swapPan)('cancel');
        return;
      }
      if (claimed.value) {
        claimed.value = false;
        if (!success) {
          progress.value = integrated
            ? startRatio.value
            : withTiming(max > min ? (current - min) / (max - min) : 0);
          runOnJS(haptics.reset)();
          if (onCancel) runOnJS(onCancel)();
        }
      }
    });
  const tap = Gesture.Tap()
    .enabled(!disabled)
    .onEnd((event, success) => {
      if (integrated) {
        if (!success || !travel) return;
        if (swap) {
          // Actual button hit boxes take precedence, including near the grip.
          if (shortcuts.some(({ value }) => Math.abs(event.x - 76 - (travel * value) / 100) <= 22)) return;
          if (Math.abs(event.x - 76 - (travel * current) / 100) <= 12) return;
          return runOnJS(adjust)(swapStep(event.x, travel, shortcuts));
        }
        const p = Math.max(0, Math.min(100, ((event.x - 76) * 100) / travel));
        const stop = Math.round(p / 25) * 25;
        // The landmark Pressables own their entire 44-unit hit area.
        if (stop > 0 && (Math.abs(p - stop) * travel) / 100 <= 22) return;
        runOnJS(adjust)(p <= 2 ? 0 : p);
        return;
      }
      runOnJS(haptics.reset)();
      if (onStart) runOnJS(onStart)();
      if (travel && max > min) {
        const ratio = Math.max(0, Math.min(1, (event.x - (compactLabel ? 76 : 15)) / travel));
        const next = normalizeSliderValue(min + ratio * (max - min), min, max, step);
        progress.value = withTiming(ratio);
        runOnJS(sendChange)(next);
        if (onEnd) runOnJS(onEnd)(next);
      }
    });
  const gesture = Gesture.Race(pan, tap);
  const integratedFill = useAnimatedStyle(() => ({
    width: 96 + travel * Math.min(1, Math.max(0, progress.value)),
  }));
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
  if (compactLabel)
    return (
      <GestureDetector gesture={gesture}>
        <View
          onLayout={onLayout}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={compactLabel}
          accessibilityState={{ disabled }}
          accessibilityValue={{ min, max, now: current, text: formatLabel(current) }}
          accessibilityActions={accessibilityActions}
          onAccessibilityAction={onAccessibilityAction}
          style={{
            minHeight: 35,
            padding: 4,
            borderRadius: 20,
            backgroundColor: '#031F2C',
            justifyContent: 'center',
            overflow: 'hidden',
          }}
        >
          <Text
            style={{ position: 'absolute', right: 20, color: '#9CB8C2', fontSize: 15, fontWeight: '700' }}
          >
            {formatLabel(max)}
          </Text>
          <Animated.View
            style={[
              {
                minHeight: 27,
                borderRadius: 18,
                paddingHorizontal: 16,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                backgroundColor: '#FFD166',
              },
              integratedFill,
              { maxWidth: '100%' },
            ]}
          >
            <Text style={{ color: '#031F2C', fontSize: 17, fontWeight: '700' }}>{formatLabel(current)}</Text>
            <View style={{ width: 4, height: 18, borderRadius: 2, backgroundColor: '#806733' }} />
          </Animated.View>
        </View>
      </GestureDetector>
    );
  if (integrated)
    return (
      <GestureDetector gesture={gesture}>
        <View
          onLayout={onLayout}
          style={{ height: 36, borderRadius: 18, backgroundColor: '#031F2C', justifyContent: 'center' }}
        >
          <Animated.View
            // Detach the previous native animation when switching to a fixed private fill.
            key={masked ? 'masked' : 'interactive'}
            pointerEvents="none"
            style={[
              styles.fill,
              {
                left: 4,
                backgroundColor: '#FFD166',
                borderRadius: 15,
                overflow: 'hidden',
                zIndex: 1,
                height: 30,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingLeft: 14,
                paddingRight: 18,
              },
              masked ? { width: 96 } : integratedFill,
            ]}
          >
            <Text style={{ color: '#031F2C', fontWeight: '700' }}>{masked ? '••••' : formatLabel(value)}</Text>
            <View
              style={{
                width: 4,
                height: 16,
                borderRadius: 2,
                backgroundColor: '#031F2C',
                opacity: current > 12.5 && Math.abs(current - 25 * Math.round(current / 25)) < 10 ? 0 : 0.7,
              }}
            />
            <View
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{ position: 'absolute', inset: 0 }}
            >
              {landmarks.map(({ value: stop, label }) => (
                <View
                  key={label}
                  style={{
                    position: 'absolute',
                    left: 72 + (travel * stop) / 100 - 22,
                    width: 44,
                    height: 30,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '600', color: '#031F2C' }}>
                    {label.replace('%', '')}
                  </Text>
                  {current === stop && (
                    <View
                      style={{
                        position: 'absolute',
                        bottom: 1,
                        width: 4,
                        height: 4,
                        borderRadius: 2,
                        backgroundColor: '#031F2C',
                      }}
                    />
                  )}
                </View>
              ))}
            </View>
          </Animated.View>
          <View
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel="Percentage of spendable balance"
            accessibilityState={swap ? { disabled } : undefined}
            accessibilityValue={
              masked ? { text: 'Percentage hidden' } : { min, max, now: current, text: formatLabel(value) }
            }
            accessibilityActions={swap && disabled ? [] : accessibilityActions}
            onAccessibilityAction={onAccessibilityAction}
            style={{ width: 76, height: 36 }}
          />
          {landmarks.map(({ value: stop, label }) => {
            const center = 76 + (travel * stop) / 100;
            return (
              <Pressable
                key={label}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={label}
                onPress={() => adjust(stop)}
                style={{
                  position: 'absolute',
                  left: center - 22,
                  width: 44,
                  height: 36,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ fontSize: 13, color: '#9CB8C2', fontWeight: '600' }}>
                  {label.replace('%', '')}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </GestureDetector>
    );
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
