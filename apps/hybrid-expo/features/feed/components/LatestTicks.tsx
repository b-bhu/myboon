import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FEED_TOKENS } from '../feed-design';
import { latestStamp } from '../latest-time';

export function LatestTicks({ items, index, onSelect, onInteraction, height = 140 }: {
  items: TimelineUpdate[]; index: number; onSelect: (index: number) => void; height?: number;
  onInteraction?: (held: boolean) => void;
}) {
  const [held, setHeld] = useState(false);
  const last = items.length - 1;
  if (last < 1) return null;
  const selected = items[index]!;
  const length = height - 36;
  function choose(position: number) {
    const next = Math.max(0, Math.min(last, Math.round(position)));
    if (next !== index) onSelect(next);
  }
  function finish() {
    setHeld(false);
    onInteraction?.(false);
  }
  return <View style={[styles.dial, { height }]} accessible accessibilityRole="adjustable"
    accessibilityLabel={selected.entityName + ' report'}
    accessibilityHint="Increase for newer reports, decrease for older reports"
    accessibilityValue={{ min: 1, max: items.length, now: items.length - index,
      text: latestStamp(Date.parse(selected.publishedAt)) + '. ' + selected.headline }}
    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
    onAccessibilityAction={({ nativeEvent }) => {
      if (nativeEvent.actionName === 'increment') choose(index - 1);
      if (nativeEvent.actionName === 'decrement') choose(index + 1);
    }}
    onStartShouldSetResponder={() => true}
    onResponderGrant={event => {
      onInteraction?.(true);
      setHeld(true);
      choose((event.nativeEvent.locationY - 18) * last / length);
      return true;
    }}
    onResponderMove={event => choose((event.nativeEvent.locationY - 18) * last / length)}
    onResponderTerminationRequest={() => false}
    onResponderRelease={finish}
    onResponderTerminate={finish}>
    <View pointerEvents="none" style={[styles.track, { height: length }]}>
      {items.map((item, i) => <View key={item.id}
        style={[styles.tick, { top: i * length / last - 1 }, held && styles.held, i === index && styles.current]} />)}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  dial: { width: 46, alignItems: 'center', justifyContent: 'center' },
  track: { width: 1, backgroundColor: '#336172', alignItems: 'center' },
  tick: { position: 'absolute', width: 9, height: 1, backgroundColor: '#719aa8' },
  held: { width: 13, backgroundColor: '#afd5df' },
  current: { width: 20, height: 2, backgroundColor: FEED_TOKENS.colors.accent, zIndex: 1 },
});
