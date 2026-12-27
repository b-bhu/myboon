import { StyleSheet, Text, View } from 'react-native';
import { swapTheme as color } from '@/features/swap/swap.theme';
import {
  SEND_CHECKING_STRIP,
  rentLineText,
  shortSendAddress,
  type SendStage,
} from '@/features/wallet/send-panel.state';

export function SendStrip({
  stage,
  amountLabel,
  address,
  rentLamports,
}: {
  stage: SendStage;
  amountLabel: string;
  address: string;
  rentLamports: number | null;
}) {
  const intent = amountLabel + ' USDC to ' + shortSendAddress(address);
  return (
    <View testID="send-facts" style={styles.strip} accessibilityLiveRegion="polite">
      <Text style={styles.line}>Solana · USDC · Network fee unavailable</Text>
      {rentLamports !== null && rentLamports > 0 && Number.isSafeInteger(rentLamports) && (
        <Text style={styles.line}>{rentLineText(rentLamports)}</Text>
      )}
      {stage === 'checking' && <Text style={styles.line}>{SEND_CHECKING_STRIP}</Text>}
      {stage === 'pending' && <Text style={styles.line}>Sending {intent}</Text>}
      {stage === 'done' && <Text style={[styles.line, { color: color.positive }]}>Sent {intent}</Text>}
      {stage === 'failed' && (
        <Text style={[styles.line, { color: color.error }]}>
          Send failed. Check the details before retrying.
        </Text>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  strip: { minHeight: 39, justifyContent: 'center', paddingVertical: 4, gap: 2 },
  line: { fontSize: 12, color: color.dim, textAlign: 'center' },
});
