import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import InteractionExample from './Interaction.example';
import RollingNumberExample from './RollingNumber.example';
import SegmentedControlExample from './SegmentedControl.example';
import RangeIndicatorExample from './RangeIndicator.example';
import TimeScrubberExample from './useTimeScrubber.example';
import ActionTrayExample from './ActionTray.example';
import AmountInputExample from './AmountInput.example';
import StretchSliderExample from './StretchSlider.example';
import HoldToConfirmExample from './HoldToConfirm.example';

const examples = [
  { id: 'interaction', title: 'Interaction and haptics', Component: InteractionExample },
  { id: 'rolling-number', title: 'Rolling number', Component: RollingNumberExample },
  { id: 'segments', title: 'Segmented control', Component: SegmentedControlExample },
  { id: 'range', title: 'Range indicator', Component: RangeIndicatorExample },
  { id: 'scrubber', title: 'Time scrubber', Component: TimeScrubberExample },
  { id: 'tray', title: 'Action tray', Component: ActionTrayExample },
  { id: 'amount', title: 'Amount input', Component: AmountInputExample },
  { id: 'stretch', title: 'Stretch slider', Component: StretchSliderExample },
  { id: 'hold', title: 'Hold to confirm', Component: HoldToConfirmExample },
];

export default function Gallery() {
  const [selected, setSelected] = useState(examples[0].id);
  const Example = examples.find((item) => item.id === selected)!.Component;
  return (
    <ScrollView contentContainerStyle={styles.root}>
      <Text style={styles.title}>UI examples</Text>
      <View style={styles.tabs}>
        {examples.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityState={{ selected: item.id === selected }}
            onPress={() => setSelected(item.id)}
            style={styles.tab}
          >
            <Text style={styles.copy}>{item.title}</Text>
          </Pressable>
        ))}
      </View>
      <Example />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flexGrow: 1,
    padding: tokens.spacing.lg,
    gap: tokens.spacing.lg,
    backgroundColor: semantic.background.screen,
  },
  title: { color: semantic.text.primary, fontSize: 22, fontWeight: '700' },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: tokens.spacing.xs },
  tab: {
    padding: tokens.spacing.sm,
    borderRadius: tokens.radius.sm,
    backgroundColor: semantic.background.surface,
  },
  copy: { color: semantic.text.primary },
});
