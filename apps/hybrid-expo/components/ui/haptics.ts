import * as Haptics from 'expo-haptics';
import { useCallback, useRef } from 'react';

type HapticKind = 'selection' | 'threshold' | 'complete';
const minimumGapMs = 45;

/** Safe optional haptics with once-per-key threshold feedback for a single interaction. */
export function useInteractionHaptics(enabled = true) {
  const lastAt = useRef(0);
  const thresholds = useRef(new Set<string>());
  const fire = useCallback(
    (kind: HapticKind, key?: string) => {
      if (!enabled) return;
      if (kind === 'threshold') {
        if (!key || thresholds.current.has(key)) return;
        thresholds.current.add(key);
      }
      const now = Date.now();
      if (kind !== 'threshold' && now - lastAt.current < minimumGapMs) return;
      lastAt.current = now;
      const action =
        kind === 'complete'
          ? () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
          : kind === 'threshold'
            ? () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
            : () => Haptics.selectionAsync();
      try {
        void Promise.resolve(action()).catch(() => undefined);
      } catch {
        /* unsupported platform */
      }
    },
    [enabled],
  );
  const reset = useCallback(() => {
    thresholds.current.clear();
    lastAt.current = 0;
  }, []);
  return {
    selection: useCallback(() => fire('selection'), [fire]),
    threshold: useCallback((key: string) => fire('threshold', key), [fire]),
    complete: useCallback(() => fire('complete'), [fire]),
    reset,
  };
}
