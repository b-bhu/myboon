import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import RangeIndicator from '../RangeIndicator';

export default function RangeIndicatorExample() {
  const [lpMark, setLpMark] = useState(100);
  return (
    <View style={styles.card}>
      <Pressable accessibilityRole="button" onPress={() => setLpMark((value) => (value === 100 ? 107 : 100))}>
        <Text style={styles.heading}>LP range · In range · tap to move mark</Text>
      </Pressable>
      <RangeIndicator
        min={80}
        max={120}
        mark={lpMark}
        startLabel="$80"
        endLabel="$120"
        markLabel={`Current $${lpMark}`}
        description="Liquidity position"
      />
      <Text style={styles.heading}>Prediction · NO quote</Text>
      <RangeIndicator
        min={0}
        max={1}
        mark={0.37}
        fill={{ from: 0, to: 0.37, color: semantic.sentiment.negative }}
        startLabel="NO 37¢"
        endLabel="YES 63¢"
        markLabel="NO quote 37 cents"
        description="Prediction price"
        startColor={semantic.sentiment.negative}
        endColor={semantic.sentiment.positive}
      />
      <Text style={styles.heading}>Perps · triggers reversed</Text>
      <RangeIndicator
        min={90}
        max={110}
        mark={100}
        entryMark={105}
        startLabel="Take profit $110"
        endLabel="Stop loss $90"
        markLabel="Mark $100"
        description="Position triggers"
        startColor={semantic.sentiment.positive}
        endColor={semantic.sentiment.negative}
      />
      <Pressable accessibilityRole="button" onPress={() => setLpMark(100)}>
        <Text style={styles.copy}>Reset examples</Text>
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
  heading: { color: semantic.text.primary, fontWeight: '700' },
  copy: { color: semantic.text.dim },
});
