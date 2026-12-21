import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import HoldToConfirm from '../HoldToConfirm';
export default function HoldToConfirmExample() {
  const [confirmed, setConfirmed] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  return (
    <View style={styles.card}>
      <HoldToConfirm
        label="Confirm sample action"
        secondaryText={confirmed ? 'Synthetic action confirmed' : 'No wallet or transaction is connected'}
        eligible={!confirmed}
        intentKey="sample-action"
        resetKey={resetKey}
        resultText="Confirmed"
        onConfirm={() => setConfirmed(true)}
      />
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setConfirmed(false);
          setResetKey((key) => key + 1);
        }}
      >
        <Text style={styles.copy}>Reset sample</Text>
      </Pressable>
    </View>
  );
}
const styles = StyleSheet.create({
  card: {
    gap: tokens.spacing.md,
    padding: tokens.spacing.lg,
    backgroundColor: semantic.background.surface,
    borderRadius: tokens.radius.md,
  },
  copy: { color: semantic.text.dim },
});
