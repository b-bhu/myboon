import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MeteoraPositionReviewStep, type MeteoraPositionReviewStepProps } from './MeteoraPositionReviewStep';
import { METEORA_COLORS } from '../meteora.theme';

type Props = Omit<MeteoraPositionReviewStepProps, 'addMode' | 'onBack' | 'inline'> & {
  notice?: string | null;
  retry?: { label: string; run: () => void } | null;
};

/** The cost summary and swipe live outside the scrolling editor. */
export function MeteoraDepositFooter({ notice, retry, ...props }: Props) {
  return (
    <View style={styles.footer} testID="meteora-deposit-footer">
      {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
      {retry ? (
        <Pressable accessibilityRole="button" onPress={retry.run} style={styles.retry}>
          <Text style={styles.link}>{retry.label}</Text>
        </Pressable>
      ) : null}
      <MeteoraPositionReviewStep {...props} inline addMode={false} onBack={() => {}} />
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { flexShrink: 0, borderTopColor: METEORA_COLORS.border, borderTopWidth: StyleSheet.hairlineWidth },
  notice: { color: METEORA_COLORS.textDim, fontSize: 13, paddingTop: 6 },
  link: { color: METEORA_COLORS.accent, fontSize: 13, fontWeight: '600' },
  retry: { minHeight: 36, justifyContent: 'center' },
});
