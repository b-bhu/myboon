import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import { useInteractionHaptics } from '../haptics';

export default function InteractionExample() {
  const [count, setCount] = useState(0);
  const haptics = useInteractionHaptics();
  return (
    <View style={styles.card}>
      <Text style={styles.title}>Synthetic interaction</Text>
      <Text style={styles.copy}>Selection {count} · threshold 60%</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setCount((v) => v + 1);
          haptics.selection();
          if (count < 60 && count + 1 >= 60) haptics.threshold('60');
        }}
        style={styles.button}
      >
        <Text style={styles.buttonText}>Advance sample</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setCount(0);
          haptics.reset();
        }}
        style={styles.reset}
      >
        <Text style={styles.copy}>Reset</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: tokens.spacing.md,
    padding: tokens.spacing.lg,
    borderRadius: tokens.radius.md,
    backgroundColor: semantic.background.surface,
  },
  title: { color: semantic.text.primary, fontSize: 18, fontWeight: '700' },
  copy: { color: semantic.text.dim },
  button: {
    padding: tokens.spacing.md,
    borderRadius: tokens.radius.sm,
    backgroundColor: semantic.text.accent,
  },
  buttonText: { color: semantic.background.screen, fontWeight: '700' },
  reset: { alignSelf: 'flex-start', padding: tokens.spacing.sm },
});
