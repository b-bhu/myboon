import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import { useRef, useState } from 'react';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Platform, StyleSheet, View, type GestureResponderEvent } from 'react-native';
import { FEED_TOKENS } from '../feed-design';
import { latestStamp } from '../latest-time';

export function LatestTicks({ items, index, onSelect, onInteraction, height = 140 }: {
  items: TimelineUpdate[]; index: number; onSelect: (index: number) => void; height?: number;
  onInteraction?: (held: boolean) => void;
}) {
  const [held, setHeld] = useState(false);
  const drag = useRef<{ id: string; index: number } | null>(null);
  const last = items.length - 1;
  if (last < 1) return null;
  const selected = items[index]!;
  const length = height - 36;
  function choose(position: number) {
    const next = Math.max(0, Math.min(last, Math.round(position)));
    if (next === (drag.current?.index ?? index)) return;
    if (drag.current) drag.current.index = next;
    onSelect(next);
  }
  function pick(y: number) {
    if (drag.current && Number.isFinite(y)) choose((y - 18) * last / length);
  }
  function start(id: string, y: number) {
    drag.current = { id, index };
    onInteraction?.(true);
    setHeld(true);
    pick(y);
  }
  function move({ nativeEvent }: GestureResponderEvent) {
    if (drag.current && nativeEvent.identifier === drag.current.id) pick(nativeEvent.locationY);
  }
  // Android can coalesce the last moves. Both end callbacks may fire for
  // one touch, so consume its final position only once.
  function finish(event?: GestureResponderEvent) {
    if (!drag.current || (event && event.nativeEvent.identifier !== drag.current.id)) return;
    if (event) move(event);
    drag.current = null;
    setHeld(false);
    onInteraction?.(false);
  }
  // Android's native refresh control can intercept before JS handles a
  // responder grant. Activate on ACTION_DOWN inside the list only. The
  // reader lives in a separate Modal outside the app's gesture root.
  const native = Platform.OS === 'android' && !!onInteraction;
  const responders = native ? {} : {
    onStartShouldSetResponder: () => true,
    onResponderGrant: ({ nativeEvent }: GestureResponderEvent) => {
      start(nativeEvent.identifier, nativeEvent.locationY);
      return true;
    },
    onResponderMove: move,
    onResponderTerminationRequest: () => false,
    onResponderRelease: finish,
    onTouchEnd: finish,
    onTouchCancel: () => finish(),
    onResponderTerminate: () => finish(),
  };
  const dial = <View style={[styles.dial, { height }]} accessible accessibilityRole="adjustable"
    accessibilityLabel={selected.entityName + ' report'}
    accessibilityHint="Increase for newer reports, decrease for older reports"
    accessibilityValue={{ min: 1, max: items.length, now: items.length - index,
      text: latestStamp(Date.parse(selected.publishedAt)) + '. ' + selected.headline }}
    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
    onAccessibilityAction={({ nativeEvent }) => {
      if (nativeEvent.actionName === 'increment') choose(index - 1);
      if (nativeEvent.actionName === 'decrement') choose(index + 1);
    }}
    {...responders}>
    <View pointerEvents="none" style={[styles.track, { height: length }]}>
      {items.map((item, i) => <View key={item.id}
        style={[styles.tick, { top: i * length / last - 1 }, held && styles.held, i === index && styles.current]} />)}
    </View>
  </View>;
  if (!native) return dial;
  const gesture = Gesture.LongPress().minDuration(0).maxDistance(10000)
    .shouldCancelWhenOutside(false).runOnJS(true)
    .onStart(event => start('native', event.y))
    .onTouchesMove(event => {
      const finger = event.changedTouches[0];
      if (finger && event.numberOfTouches === 1) pick(finger.y);
    })
    .onFinalize((event, success) => {
      if (success) pick(event.y);
      finish();
    });
  return <GestureDetector gesture={gesture}>{dial}</GestureDetector>;
}

const styles = StyleSheet.create({
  dial: { width: 46, alignItems: 'center', justifyContent: 'center' },
  track: { width: 1, backgroundColor: '#336172', alignItems: 'center' },
  tick: { position: 'absolute', width: 9, height: 1, backgroundColor: '#719aa8' },
  held: { width: 13, backgroundColor: '#afd5df' },
  current: { width: 20, height: 2, backgroundColor: FEED_TOKENS.colors.accent, zIndex: 1 },
});
