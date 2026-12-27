import { Pressable, StyleSheet, Text, View } from 'react-native';
import HoldToConfirm from '@/components/ui/HoldToConfirm';
import { swapTheme as color } from '@/features/swap/swap.theme';
import { sendSliderCopy, type SendSliderInput } from '@/features/wallet/send-panel.state';

export function SendSlider({
  input,
  intentKey,
  minHeight,
  onEnter,
  onConfirm,
  onCheck,
}: {
  input: SendSliderInput;
  intentKey: string;
  minHeight: number;
  onEnter: () => void;
  onConfirm: () => void;
  onCheck: () => void;
}) {
  const { strong, small } = sendSliderCopy(input);
  if ((input.stage === 'failed' || input.stage === 'idle') && !input.offReason) {
    return (
      <HoldToConfirm
        key={intentKey}
        walletHeight={minHeight}
        walletAlternative
        label={strong}
        secondaryText={small}
        eligible
        intentKey={intentKey}
        resetKey={input.stage}
        onConfirm={onConfirm}
        alternativeLabel={input.stage === 'failed' ? 'Confirm retry send' : 'Confirm send'}
      />
    );
  }
  const done = input.stage === 'done';
  const press =
    input.stage === 'checking'
      ? onCheck
      : (input.stage === 'idle' || input.stage === 'failed') && input.offReason === 'no-amount'
        ? onEnter
        : undefined;
  const Target = press ? Pressable : View;
  return (
    <Target
      accessible
      accessibilityRole={press ? 'button' : 'text'}
      accessibilityLabel={strong}
      accessibilityHint={small}
      accessibilityState={{ disabled: !press && !done, busy: input.stage === 'pending' }}
      style={[styles.track, { minHeight }]}
      onPress={press}
    >
      <Text style={[styles.strong, !press && styles.disabled, done && styles.done]}>{strong}</Text>
      <Text style={styles.small}>{small}</Text>
    </Target>
  );
}
const styles = StyleSheet.create({
  track: {
    borderRadius: 32,
    backgroundColor: '#0A4A60',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 10,
  },
  strong: { fontSize: 15, fontWeight: '700', color: color.text, textAlign: 'center' },
  small: { fontSize: 12, color: color.dim, textAlign: 'center' },
  disabled: { color: color.dim },
  done: { color: color.positive },
});
