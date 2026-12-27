import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View, type GestureResponderEvent } from 'react-native';
import type { Segment } from './holding-allocation';
import { swapTheme as c } from '@/features/swap/swap.theme';

type Props = {
  scope: string;
  segments: ReadonlyMap<string, Segment>;
  hidden: boolean;
  active: boolean;
  reset?: boolean;
  loading: boolean;
};

export function useAllocation({ scope, segments, hidden, active, reset, loading }: Props) {
  const [pin, setPin] = useState<{ scope: string; id: string } | null>(null);
  const [width, setWidth] = useState(0);
  const visible = active && !hidden && !reset;
  const list = [...segments.values()];
  // Tie gestures to one committed layout, even if a previous order or width later returns.
  const layout = JSON.stringify(list.map(({ id, value }) => [id, value]));
  const frame = useMemo(() => Symbol(), [scope, visible, layout, width]);
  const current = useRef<symbol | null>(null);
  const returning = useRef(false);
  const start = useRef({ frame, x: 0, y: 0, offset: 0 });
  const [preview, setPreview] = useState<{ frame: symbol; id: string; hold: boolean } | null>(null);
  const isCurrent = () => current.current === frame;
  const pinned = visible && pin?.scope === scope && segments.has(pin.id) ? pin.id : null;
  const inspecting = visible && preview?.frame === frame ? preview.id : null;
  const focus = inspecting ?? pinned;

  useLayoutEffect(() => {
    current.current = active && !reset ? frame : null;
    return () => { current.current = null; };
  }, [active, reset, frame]);

  useLayoutEffect(() => {
    // A managed visit suspends the read. On return LP details may still be in flight.
    if (reset || hidden || pin?.scope !== scope) {
      returning.current = false;
      if (pin) setPin(null);
    } else if (!active) {
      returning.current = true;
    } else if (pinned || !returning.current || !loading) {
      returning.current = false;
      if (!pinned) setPin(null);
    }
  }, [scope, active, reset, hidden, loading, pin, pinned]);

  // RN Pressability delivers a pending release to the latest props of a
  // surviving Pressable. Replace only the touch target when its geometry,
  // value or identity changes. The pin and the rest of the row retain source identity.
  function pressKey(id: string) {
    const segment = segments.get(id);
    return JSON.stringify([scope, visible, width, id, segment?.value, segment?.index, segment?.start, segment?.end]);
  }

  function toggle(id: string) {
    if (!visible || !isCurrent() || !segments.has(id)) return;
    setPin((previous) => previous?.id === id && previous.scope === scope ? null : { scope, id });
  }
  const currentClear = useRef<(() => void) | null>(null);
  const clearPin = pinned && !inspecting ? () => {
    if (currentClear.current === clearPin) setPin(null);
  } : undefined;
  useLayoutEffect(() => {
    currentClear.current = clearPin ?? null;
    return () => { currentClear.current = null; };
  });
  function release() {
    if (isCurrent()) setPreview(null);
  }
  function move({ nativeEvent }: GestureResponderEvent) {
    if (!isCurrent() || !width || start.current.frame !== frame) return;
    const { x, offset } = start.current;
    const position = Math.min(width, Math.max(0, offset + nativeEvent.pageX - x));
    const target = list.find((segment) => position <= segment.end * width);
    if (target) {
      setPreview((prev) => prev?.frame === frame && prev.id === target.id && !prev.hold
        ? prev : { frame, id: target.id, hold: false });
    }
  }

  const bar = visible && list.length > 0 && (
    <View
      style={{ height: 32, overflow: 'hidden' }}
      onLayout={({ nativeEvent }) => {
        if (isCurrent()) setWidth(nativeEvent.layout.width);
      }}
      onStartShouldSetResponderCapture={({ nativeEvent: e }) => {
        if (isCurrent()) start.current = { frame, x: e.pageX, y: e.pageY, offset: e.locationX ?? 0 };
        return false;
      }}
      onMoveShouldSetResponderCapture={({ nativeEvent: e }) =>
        isCurrent() && start.current.frame === frame && Math.abs(e.pageX - start.current.x) > Math.max(5, Math.abs(e.pageY - start.current.y))
      }
      onResponderGrant={move}
      onResponderMove={move}
      onResponderRelease={release}
      onResponderTerminate={release}
    >
      {list.map(({ id, name, share, color, start: left, end }) => (
        <Pressable
          key={pressKey(id)}
          accessibilityRole="button"
          accessibilityLabel={name + ' ' + share + ' of known value'}
          accessibilityState={{ selected: pinned === id }}
          delayLongPress={230}
          onPressIn={({ nativeEvent: e }) => {
            if (isCurrent()) start.current = {
              frame, x: e.pageX, y: e.pageY, offset: left * width + e.locationX,
            };
          }}
          onLongPress={() => {
            if (isCurrent()) setPreview({ frame, id, hold: true });
          }}
          onPressOut={() => {
            if (isCurrent()) setPreview((prev) => prev?.hold && prev.id === id ? null : prev);
          }}
          onPress={() => toggle(id)}
          style={{
            position: 'absolute', top: 0, bottom: 0, left: `${left * 100}%`, right: `${(1 - end) * 100}%`,
            justifyContent: 'center', overflow: 'hidden',
          }}
        >
          <View
            pointerEvents="none"
            style={{
              marginHorizontal: (end - left) * width >= 8 ? 1 : 0,
              height: focus === id ? 19 : 12,
              borderRadius: 4,
              backgroundColor: color,
              opacity: focus && focus !== id ? 0.42 : 1,
              justifyContent: 'center',
              alignItems: 'center',
            }}
          >
            {focus === id && <View style={{ width: 3, height: 10, borderRadius: 2, backgroundColor: c.navy }} />}
          </View>
        </Pressable>
      ))}
    </View>
  );
  return {
    bar,
    isCurrent,
    allocation: { segments, focus, pinned, toggle, pressKey },
    clearPin,
  };
}
