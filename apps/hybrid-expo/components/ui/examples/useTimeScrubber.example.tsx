import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTimeScrubber } from '../useTimeScrubber';

const times = Array.from({ length: 8 }, (_, index) => Date.UTC(2026, 11, 14 + index));
const first = [20, 21, null, 24, 25, 26, 27, 28];
const second = [null, 61, 63, 66, null, 70, 72, 75];

export default function TimeScrubberExample() {
  const [window, setWindow] = useState(0);
  const visibleTimes = window ? times.slice(2, 7) : times;
  const scrubber = useTimeScrubber({
    times: visibleTimes,
    bounds: { start: visibleTimes[0]!, end: visibleTimes.at(-1)! },
    width: 280,
    resetKey: String(window),
  });
  const inspect = (values: (number | null)[]) => {
    const index = scrubber.selectedTime === null ? values.length - 1 : times.indexOf(scrubber.selectedTime);
    const value = values[index] ?? null;
    return `${new Date(times[index]!).toLocaleDateString()} · ${value === null ? 'Gap' : value}`;
  };
  return (
    <View style={{ padding: 20, gap: 12 }}>
      <Text>Shared chart time · example data</Text>
      <Text>Asset A · {inspect(first)}</Text>
      <Text>Asset B · {inspect(second)}</Text>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous sample"
          onPress={scrubber.previous}
        >
          <Text>Previous</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Next sample" onPress={scrubber.next}>
          <Text>Next</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Latest sample" onPress={scrubber.end}>
          <Text>Latest</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change window"
          onPress={() => setWindow((value) => 1 - value)}
        >
          <Text>Change window</Text>
        </Pressable>
      </View>
    </View>
  );
}
