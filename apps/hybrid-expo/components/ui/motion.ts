import { useEffect } from 'react';
import {
  cancelAnimation,
  useReducedMotion,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import type { WithSpringConfig, WithTimingConfig } from 'react-native-reanimated';

/** Shared reduced-motion preference for UI controls. */
export function useMotionPreference(): boolean {
  return useReducedMotion();
}

/** Decorative motion snaps when reduced motion is enabled. */
export function motionTiming(
  duration: number,
  reducedMotion: boolean,
  config: Omit<WithTimingConfig, 'duration'> = {},
) {
  return (toValue: number) => withTiming(toValue, { ...config, duration: reducedMotion ? 0 : duration });
}

/** Decorative springs snap when reduced motion is enabled. */
export function motionSpring(reducedMotion: boolean, config: WithSpringConfig = {}) {
  return (toValue: number) => (reducedMotion ? toValue : withSpring(toValue, config));
}

/** Cancels an active shared-value animation when its owner unmounts. */
export function useCancelAnimationOnUnmount<T>(value: SharedValue<T>): void {
  useEffect(() => () => cancelAnimation(value), [value]);
}
