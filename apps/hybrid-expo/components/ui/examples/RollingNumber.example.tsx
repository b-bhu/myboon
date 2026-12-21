import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import RollingNumber from '../RollingNumber';

export default function RollingNumberExample() {
  const [step, setStep] = useState(0);
  const [masked, setMasked] = useState(false);
  const values = ['$999.98', '$1,000.02', '-$1,000.125'];
  return (
    <View style={styles.card}>
      <RollingNumber value={values[step % values.length]} masked={masked} />
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={() => setStep((v) => v + 1)} style={styles.button}>
          <Text style={styles.label}>Next value</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => setMasked((v) => !v)} style={styles.button}>
          <Text style={styles.label}>{masked ? 'Reveal' : 'Mask'}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setStep(0);
            setMasked(false);
          }}
        >
          <Text style={styles.label}>Reset</Text>
        </Pressable>
      </View>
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
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: tokens.spacing.sm },
  button: {
    padding: tokens.spacing.sm,
    borderRadius: tokens.radius.sm,
    backgroundColor: semantic.background.lift,
  },
  label: { color: semantic.text.primary },
});
