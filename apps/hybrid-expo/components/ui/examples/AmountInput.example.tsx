import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import { AmountInput } from '../AmountInput';
export default function AmountInputExample() {
  const [value, setValue] = useState('0.');
  const [unit, setUnit] = useState('SOL');
  return (
    <View style={styles.card}>
      <AmountInput
        value={value}
        onChangeText={setValue}
        precision={4}
        localeSeparator=","
        unit={unit}
        onToggleUnit={() => setUnit((current) => (current === 'SOL' ? 'USDC' : 'SOL'))}
        availableText="Available · 2.4000 SOL"
        projectedText="Projected · 1.9500 SOL"
        showKeypad
      />
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setValue('0.');
          setUnit('SOL');
        }}
      >
        <Text style={styles.reset}>Reset sample</Text>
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
  reset: { color: semantic.text.dim },
});
