import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import StretchSlider from '../StretchSlider';
export default function StretchSliderExample() {
  const [value, setValue] = useState(50);
  return (
    <View style={styles.card}>
      <StretchSlider
        min={0}
        max={100}
        step={1}
        value={value}
        formatLabel={(v) => `${v}%`}
        shortcuts={[
          { label: '25', value: 25 },
          { label: '50', value: 50 },
          { label: '75', value: 75 },
          { label: 'Max', value: 100 },
        ]}
        onChange={setValue}
        trailingDecoration={<Text style={styles.decoration}>›</Text>}
      />
      <Text style={styles.copy}>Synthetic value · {value}%</Text>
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
  decoration: { color: semantic.text.dim },
});
