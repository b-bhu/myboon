/**
 * SendSlider — the Send mode's slider (issue #825, frames "Send · empty",
 * "Send", "Send · in progress", "Send · done", "Send · failed").
 *
 * Ready and failed reuse Swap's `SwipeToConfirm` unchanged: the same swipe,
 * with Send's words passed in as an idle line (a failed send is retried by
 * sliding again — the frame says "Slide to retry"). Off, pending and done are
 * static 54-tall tracks with the same shape.
 */

import { Pressable, StyleSheet, Text, View } from 'react-native';
import HoldToConfirm from '@/components/ui/HoldToConfirm';
import { swapTheme } from '@/features/swap/swap.theme';
import { sendSliderCopy, type SendSliderInput } from '@/features/wallet/send-panel.state';

export function SendSlider({
  input,
  intentKey,
  onSwipe,
  onCheck,
}: {
  input: SendSliderInput;
  intentKey: string;
  onSwipe: () => void;
  /** Checks an unknown send on the chain; never sends (#1122). */
  onCheck: () => void;
}) {
  const copy = sendSliderCopy(input);
  const swipeable = input.stage === 'failed' || (input.stage === 'idle' && input.ready);
  const small = input.stage === 'idle' ? 'Hold to send' : copy.small;
  if (swipeable) {
    return (
      <HoldToConfirm
        key={intentKey}
        label={input.stage === 'failed' ? 'Hold to retry send' : 'Hold to send'}
        secondaryText={input.stage === 'failed' ? copy.small : copy.strong}
        eligible={input.ready}
        intentKey={intentKey}
        resetKey={input.stage}
        onConfirm={onSwipe}
        alternativeLabel={input.stage === 'failed' ? 'Confirm retry send' : 'Confirm send'}
      />
    );
  }
  if (input.stage === 'checking') {
    return (
      <Pressable
        onPress={onCheck}
        accessibilityRole="button"
        accessibilityLabel={copy.strong}
        style={styles.track}
      >
        <Text style={styles.small} numberOfLines={1}>
          {small}
        </Text>
        <Text style={styles.strong} numberOfLines={1}>
          {copy.strong}
        </Text>
      </Pressable>
    );
  }
  const done = input.stage === 'done';
  return (
    <View
      accessible
      accessibilityLabel={copy.strong}
      accessibilityState={{ disabled: !done, busy: input.stage === 'pending' }}
      style={[styles.track, done && styles.done, input.stage === 'idle' && styles.off]}
    >
      <Text style={styles.small} numberOfLines={1}>
        {small}
      </Text>
      <Text style={[styles.strong, done && styles.strongDone]} numberOfLines={1}>
        {copy.strong}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 54,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: swapTheme.gold,
    backgroundColor: swapTheme.navy,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  off: { borderColor: swapTheme.border },
  done: { borderColor: swapTheme.positive },
  small: { fontSize: 10, fontWeight: '500', color: swapTheme.dim },
  strong: { fontSize: 12, fontWeight: '700', color: swapTheme.text },
  strongDone: { color: swapTheme.positive },
});
