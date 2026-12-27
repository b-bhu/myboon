import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  withRepeat,
} from 'react-native-reanimated';
import { semantic, tokens } from '@/theme';

const holdDuration = 1300;
const rewindDuration = 350;
export type HoldToConfirmProps = {
  walletHeight?: number;
  /** Offer two deliberate screen reader activations on the same wallet target. */
  walletAlternative?: boolean;
  actionColor?: string;
  label: string;
  secondaryText?: string;
  eligible: boolean;
  intentKey: string;
  busy?: boolean;
  resultText?: string;
  onConfirm: () => void;
  resetKey?: string | number;
  alternativeLabel?: string;
  holdOnly?: boolean;
};
export default function HoldToConfirm({
  walletHeight,
  walletAlternative = false,
  actionColor,
  label,
  secondaryText,
  eligible,
  intentKey,
  busy = false,
  resultText,
  onConfirm,
  resetKey = 0,
  alternativeLabel = 'Confirm action',
  holdOnly = false,
}: HoldToConfirmProps) {
  const [width, setWidth] = useState(0);
  const reduced = useReducedMotion();
  const progress = useSharedValue(0);
  const [holding, setHolding] = useState(false);
  const gleam = useSharedValue(0);
  useEffect(() => {
    gleam.value =
      walletHeight && !reduced && eligible && !holding && !busy
        ? withRepeat(withTiming(1, { duration: 3200, easing: Easing.linear }), -1, false)
        : 0;
    return () => {
      gleam.value = 0;
    };
  }, [walletHeight, reduced, eligible, holding, busy, gleam]);
  const sweep = useAnimatedStyle(() => ({
    transform: [{ translateX: width * (Math.min(1, gleam.value / 0.65) * 2 - 1) }, { rotate: '15deg' }],
  }));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generation = useRef(0);
  const latched = useRef(false);
  const currentIntent = useRef(intentKey);
  currentIntent.current = intentKey;
  const foreground = useRef(false);
  const [armedGeneration, setArmedGeneration] = useState<number | null>(null);
  const armed = armedGeneration !== null;

  const complete = useCallback(() => {
    if (!eligible || busy || latched.current || !foreground.current) return;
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
    setArmedGeneration(null);
    if (latched.current) return;
    progress.value = walletHeight
      ? withTiming(0, {
          duration: rewindDuration * progress.value,
          easing: Easing.linear,
          reduceMotion: ReduceMotion.Never,
        })
      : reduced
        ? 0
        : withTiming(0, { duration: rewindDuration });
  }, [progress, reduced, walletHeight]);
  const start = useCallback(() => {
    if (!eligible || busy || latched.current || !foreground.current) return;
    if (timer.current) clearTimeout(timer.current);
    setArmedGeneration(null);
    setHolding(true);
    if (walletHeight) progress.value = 0;
    progress.value = walletHeight
      ? withTiming(1, { duration: holdDuration, easing: Easing.linear, reduceMotion: ReduceMotion.Never })
      : reduced
        ? 0
        : withTiming(1, { duration: holdDuration });
    const expectedIntent = intentKey;
    generation.current += 1;
    const expectedGeneration = generation.current;
    timer.current = setTimeout(() => {
      timer.current = null;
      if (generation.current !== expectedGeneration || currentIntent.current !== expectedIntent) return;
      completeRef.current();
    }, holdDuration);
  }, [busy, eligible, intentKey, progress, reduced, walletHeight]);
  useLayoutEffect(() => {
    generation.current += 1;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    latched.current = false;
    setHolding(false);
    setArmedGeneration(null);
    progress.value = walletHeight
      ? withTiming(0, {
          duration: rewindDuration * progress.value,
          easing: Easing.linear,
          reduceMotion: ReduceMotion.Never,
        })
      : 0;
  }, [intentKey, resetKey, progress, walletHeight]);
  useLayoutEffect(() => {
    if (!eligible || busy) cancel();
  }, [eligible, busy, cancel]);
  useLayoutEffect(() => {
    foreground.current = AppState.currentState == null || AppState.currentState === 'active';
    const subscription = AppState.addEventListener('change', (state) => {
      foreground.current = state === 'active';
      if (!foreground.current) cancel();
    });
    return () => {
      foreground.current = false;
      subscription.remove();
      cancel();
    };
  }, [cancel]);

  // A delayed second activation must belong to this exact arm, even when
  // focus returns to the same intent and the user arms it again.
  function activate() {
    if (!eligible || busy || latched.current || !foreground.current || currentIntent.current !== intentKey) return;
    if (armedGeneration !== null) {
      if (armedGeneration === generation.current) completeRef.current();
      return;
    }
    cancel();
    setArmedGeneration(generation.current);
  }
  const fill = useAnimatedStyle(() => ({ width: `${Math.max(0, Math.min(1, progress.value)) * 100}%` }));
  if (walletHeight) {
    const copy = (ink: string) => (
      <View style={{ width: width || undefined, paddingHorizontal: 10, alignItems: 'center' }}>
        <Text style={{ color: ink, fontWeight: '700' }}>
          {walletAlternative && armed ? alternativeLabel : label}
        </Text>
        <Text style={{ color: ink, fontSize: 12, textAlign: 'center' }}>{secondaryText}</Text>
      </View>
    );
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={walletAlternative && armed ? alternativeLabel : label}
        accessibilityHint={
          walletAlternative
            ? [secondaryText, armed ? 'Activate again to confirm' : 'Hold or activate twice to confirm'].join(
                '. ',
              )
            : secondaryText
        }
        accessibilityActions={walletAlternative ? [{ name: 'activate' }] : undefined}
        onAccessibilityAction={
          walletAlternative
            ? ({ nativeEvent }) => {
                if (nativeEvent.actionName === 'activate') activate();
              }
            : undefined
        }
        disabled={!eligible || busy || latched.current}
        onPressIn={start}
        onPressOut={cancel}
        onTouchEnd={cancel}
        onTouchCancel={cancel}
        onBlur={cancel}
        pressRetentionOffset={0}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width - 2)}
        style={{
          minHeight: walletHeight,
          overflow: 'hidden',
          justifyContent: 'center',
          borderWidth: 1,
          borderColor: '#FFD166',
          borderRadius: 32,
          backgroundColor: '#031F2C',
        }}
      >
        {!!width && !reduced && eligible && !holding && !busy && (
          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: 'absolute',
                left: '42%',
                width: '16%',
                height: '160%',
                backgroundColor: '#FFD16614',
              },
              sweep,
            ]}
          />
        )}
        {copy('#FFD166')}
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.fill,
            { overflow: 'hidden', justifyContent: 'center', backgroundColor: '#FFD166' },
            fill,
          ]}
        >
          {copy('#031F2C')}
        </Animated.View>
      </Pressable>
    );
  }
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
        onTouchCancel={actionColor ? cancel : undefined}
        onTouchEnd={actionColor ? cancel : undefined}
        pressRetentionOffset={actionColor ? 0 : undefined}
        style={[
          styles.target,
          (!eligible || busy) && styles.disabled,
          actionColor
            ? {
                minHeight: 60,
                borderRadius: 30,
                opacity: 1,
                backgroundColor: eligible && !busy ? actionColor : '#0A4A60',
              }
            : null,
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[styles.fill, actionColor ? { backgroundColor: '#FFD166' } : null, fill]}
        />
        <Text
          style={[
            styles.label,
            actionColor ? { fontSize: 16, color: eligible && !busy ? '#031F2C' : '#9CB8C2' } : null,
          ]}
        >
          {latched.current && resultText ? resultText : holding ? `${label}…` : label}
        </Text>
        {secondaryText ? (
          <Text
            style={[
              styles.secondary,
              actionColor
                ? {
                    fontSize: 12,
                    fontWeight: '600',
                    textAlign: 'center',
                    color: eligible && !busy ? '#031F2C' : '#9CB8C2',
                  }
                : null,
            ]}
          >
            {secondaryText}
          </Text>
        ) : null}
      </Pressable>
      {!holdOnly && (!actionColor || eligible) && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={armed ? `Confirm ${label}` : alternativeLabel}
          accessibilityState={{ disabled: !eligible || busy || latched.current }}
          disabled={!eligible || busy || latched.current}
          onPress={activate}
          style={styles.alternative}
        >
          <Text style={styles.secondary}>{armed ? `Tap again to confirm ${label}` : alternativeLabel}</Text>
        </Pressable>
      )}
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
