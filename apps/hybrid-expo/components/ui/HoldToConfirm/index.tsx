import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { semantic, tokens } from '@/theme';

const holdDuration = 1300;
const rewindDuration = 350;
export type HoldToConfirmProps = {
  label: string;
  secondaryText?: string;
  eligible: boolean;
  intentKey: string;
  busy?: boolean;
  resultText?: string;
  onConfirm: () => void;
  resetKey?: string | number;
  alternativeLabel?: string;
};
export default function HoldToConfirm({
  label,
  secondaryText,
  eligible,
  intentKey,
  busy = false,
  resultText,
  onConfirm,
  resetKey = 0,
  alternativeLabel = 'Confirm action',
}: HoldToConfirmProps) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generation = useRef(0);
  const latched = useRef(false);
  const currentIntent = useRef(intentKey);
  currentIntent.current = intentKey;
  const [armed, setArmed] = useState(false);
  const [holding, setHolding] = useState(false);
  const complete = useCallback(() => {
    if (!eligible || busy || latched.current) return;
    latched.current = true;
    setHolding(false);
    progress.value = 1;
    onConfirm();
  }, [busy, eligible, onConfirm, progress]);
  const completeRef = useRef(complete);
  completeRef.current = complete;
  const cancel = useCallback(() => {
    generation.current += 1;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
    setArmed(false);
    if (latched.current) return;
    progress.value = reduced ? 0 : withTiming(0, { duration: rewindDuration });
  }, [progress, reduced]);
  const start = useCallback(() => {
    if (!eligible || busy || latched.current) return;
    if (timer.current) clearTimeout(timer.current);
    setArmed(false);
    setHolding(true);
    progress.value = reduced ? 0 : withTiming(1, { duration: holdDuration });
    const expectedIntent = intentKey;
    generation.current += 1;
    const expectedGeneration = generation.current;
    timer.current = setTimeout(() => {
      timer.current = null;
      if (generation.current !== expectedGeneration || currentIntent.current !== expectedIntent) return;
      completeRef.current();
    }, holdDuration);
  }, [busy, eligible, intentKey, progress, reduced]);
  useEffect(() => {
    generation.current += 1;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    latched.current = false;
    setHolding(false);
    setArmed(false);
    progress.value = 0;
  }, [intentKey, resetKey, progress]);
  useEffect(() => {
    if (!eligible || busy) cancel();
  }, [eligible, busy, cancel]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') cancel();
    });
    return () => {
      subscription.remove();
      cancel();
    };
  }, [cancel]);
  const fill = useAnimatedStyle(() => ({ width: `${Math.max(0, Math.min(1, progress.value)) * 100}%` }));
  return (
    <View style={styles.root}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint="Press and hold to confirm"
        accessibilityState={{ disabled: !eligible || busy, busy }}
        disabled={!eligible || busy || latched.current}
        onPressIn={start}
        onPressOut={cancel}
        onBlur={cancel}
        style={[styles.target, (!eligible || busy) && styles.disabled]}
      >
        <Animated.View pointerEvents="none" style={[styles.fill, fill]} />
        <Text style={styles.label}>
          {latched.current && resultText ? resultText : holding ? `${label}…` : label}
        </Text>
        {secondaryText ? <Text style={styles.secondary}>{secondaryText}</Text> : null}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={armed ? `Confirm ${label}` : alternativeLabel}
        accessibilityState={{ disabled: !eligible || busy || latched.current }}
        disabled={!eligible || busy || latched.current}
        onPress={() => {
          if (armed) complete();
          else setArmed(true);
        }}
        style={styles.alternative}
      >
        <Text style={styles.secondary}>{armed ? `Tap again to confirm ${label}` : alternativeLabel}</Text>
      </Pressable>
    </View>
  );
}
const styles = StyleSheet.create({
  root: { gap: tokens.spacing.sm },
  target: {
    minHeight: 56,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    gap: tokens.spacing.xxs,
    borderRadius: tokens.radius.md,
    backgroundColor: semantic.background.surface,
    paddingHorizontal: tokens.spacing.lg,
  },
  fill: { position: 'absolute', top: 0, bottom: 0, left: 0, backgroundColor: semantic.text.accent },
  label: { color: semantic.text.primary, fontWeight: '700', zIndex: 1 },
  secondary: { color: semantic.text.dim, zIndex: 1 },
  alternative: { alignSelf: 'center', padding: tokens.spacing.sm },
  disabled: { opacity: 0.55 },
});
