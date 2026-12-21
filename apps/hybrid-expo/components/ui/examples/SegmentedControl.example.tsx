import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import SegmentedControl from '../SegmentedControl';

const options = [
  { key: 'protocol', label: 'By protocol' },
  { key: 'asset', label: 'By asset' },
];
export default function SegmentedControlExample() {
  const [selectedKey, setSelectedKey] = useState('protocol');
  return (
    <View style={styles.card}>
      <SegmentedControl
        label="Holdings view"
        options={options}
        selectedKey={selectedKey}
        onValueChange={setSelectedKey}
      />
      <Text style={styles.copy}>Selected: {selectedKey === 'protocol' ? 'By protocol' : 'By asset'}</Text>
      <Pressable accessibilityRole="button" onPress={() => setSelectedKey('protocol')}>
        <Text style={styles.copy}>Reset</Text>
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
