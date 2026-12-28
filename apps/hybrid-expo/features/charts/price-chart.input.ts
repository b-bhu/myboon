import { useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { AppState, Platform, type View } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { Gesture } from 'react-native-gesture-handler';
import { useReducedMotion } from 'react-native-reanimated';
import { clamp } from './market-chart.viewport';
import { density, focalWindow, panWindow, type PriceProjection, type PriceWindow } from './price-chart.geometry';

const HOLD_MS = 320;

type Region = 'plot' | 'price' | 'time';
interface Input {
  plot: PriceProjection | null;
  window: PriceWindow;
  length: number;
  scale: number;
  move: (window: PriceWindow) => void;
  lockAxis: (width: number | null) => void;
  magnify: (scale: number) => void;
  inspect: (index: number | null) => void;
  reset: (region: Region) => void;
  reduced: boolean;
  interrupt: () => void;
}

function owner(current: () => Input) {
  let mode: Region | 'pending' | 'inspect' | 'pinch' | 'idle' | 'decay' = 'idle';
  let start: Input | undefined;
  let origin = { x: 0, y: 0 };
  let focal = 0;
  let previousDx: number | undefined;
  let moving = false;
  let holdEligible = false;
  let frame: number | undefined;
  let generation = 0;
  let active = true;

  function cancel(clear = true) {
    generation++;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    if (previousDx !== undefined) current().lockAxis(null);
    previousDx = undefined;
    mode = 'idle';
    start = undefined;
    if (clear) current().inspect(null);
  }

  function begin(region: Region, x: number, y: number) {
    if (!active || !current().plot) return;
    if (region === 'plot' && (mode === 'pinch' || mode === 'price' || mode === 'time')) return;
    cancel();
    holdEligible = region === 'plot';
    origin = { x, y };
    start = current();
    mode = region === 'plot' ? 'pending' : region;
  }

  function pan(dx: number) {
    if (!start?.plot) return false;
    if (dx === previousDx) return moving;
    if (previousDx === undefined) current().lockAxis(start.plot.geometry.width - start.plot.geometry.plotRight);
    previousDx = dx;
    // Reversing a drag must restore the historical anchor even at the live boundary.
    const next = dx === 0 ? start.window : panWindow(start.plot, start.window.count, start.length, dx);
    current().move(next);
    const slot = start.plot.geometry.viewport.start - dx / start.plot.pitch;
    moving = slot > 0 && slot < start.length - next.count;
    return moving;
  }

  function release(dx: number, velocity: number) {
    if (mode !== 'plot') return;
    if (!pan(dx) || current().reduced || !Number.isFinite(velocity) || Math.abs(velocity) < 40) return cancel();
    mode = 'decay';
    const id = generation;
    const speed = clamp(velocity, -3200, 3200);
    let first: number | undefined;
    const tick = (now: number) => {
      if (id !== generation) return;
      first ??= now;
      const elapsed = now - first;
      const remaining = Math.exp(-elapsed / 180);
      if (current().reduced || !pan(dx + speed * 0.18 * (1 - remaining)) ||
        elapsed >= 900 || Math.abs(speed * remaining) < 12) return cancel();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }

  // Register callbacks on the configured instances. Inline Gesture.*() chains are
  // workletized by Expo even with runOnJS(true), capturing stale copies of mode and start.
  function doubleTap(region: Region) {
    const tap = Gesture.Tap().runOnJS(true).numberOfTaps(2).maxDuration(HOLD_MS - 1).maxDistance(8);
    return tap.onEnd((_, success) => {
      if (active && success) {
        cancel();
        current().reset(region);
      }
    });
  }

  function axis(region: 'price' | 'time') {
    const drag = Gesture.Pan().runOnJS(true).maxPointers(1).minDistance(4);
    drag.onBegin(e => begin(region, e.x, e.y))
      .onUpdate(e => {
        if (mode !== region || !start?.plot) return;
        if (region === 'price') {
          current().magnify(clamp(start.scale * Math.exp(-e.translationY / 160), 0.25, 8));
        } else {
          const count = density(start.length, start.window.count * Math.exp(-e.translationX / 160));
          const g = start.plot.geometry;
          const centerTimeMs = start.plot.timeForX((g.plotLeft + g.plotRight) / 2);
          current().move(start.window.endTimeMs === null ? { count, endTimeMs: null }
            : { count, endTimeMs: centerTimeMs, centerTimeMs });
        }
      })
      .onFinalize(() => { if (mode === region) cancel(); });
    return Gesture.Simultaneous(drag, doubleTap(region));
  }

  // Native delayed activation owns the timer. Track radial drift separately:
  // the platform's touch slop is not necessarily eight logical units.
  const hold = Gesture.Pan().runOnJS(true).activateAfterLongPress(HOLD_MS).maxPointers(1);
  hold.onBegin(e => begin('plot', e.x, e.y))
    .onTouchesMove(e => {
      const t = e.allTouches[0];
      if (t && mode === 'pending' && Math.hypot(t.x - origin.x, t.y - origin.y) >= 8) {
        mode = Math.abs(t.x - origin.x) > Math.abs(t.y - origin.y) ? 'plot' : 'idle';
      }
    })
    .onStart(e => {
      if (!holdEligible || mode !== 'pending' || !start?.plot || Math.hypot(e.x - origin.x, e.y - origin.y) >= 8) return;
      mode = 'inspect';
      current().inspect(start.plot.nearest(e.x));
    })
    .onUpdate(e => {
      const { plot, inspect } = current();
      if (mode === 'inspect' && plot) inspect(plot.nearest(e.x));
    })
    .onFinalize(() => {
      holdEligible = false;
      if (mode === 'inspect') cancel();
    });

  const drag = Gesture.Pan().runOnJS(true).activeOffsetX([-8, 8]).failOffsetY([-8, 8]);
  drag.onStart(() => { if (mode === 'pending') mode = 'plot'; })
    .onUpdate(e => { if (mode === 'plot') pan(e.translationX); })
    .onEnd((e, success) => {
      if (mode === 'plot') {
        if (success) release(e.translationX, e.velocityX);
        else cancel();
      }
    })
    .onFinalize(() => { if (mode === 'pending' || mode === 'plot') cancel(); });

  const pinch = Gesture.Pinch().runOnJS(true);
  pinch.onTouchesDown(e => {
      if (e.numberOfTouches !== 2 || e.allTouches.length < 2 || mode === 'price' || mode === 'time' || !active || !current().plot) return;
      cancel();
      start = current();
      mode = 'pinch';
      focal = start.plot!.timeForX((e.allTouches[0].x + e.allTouches[1].x) / 2);
    })
    .onUpdate(e => {
      if (mode !== 'pinch' || !start?.plot || e.numberOfPointers < 2 || !Number.isFinite(e.focalX) || !(e.scale > 0)) return;
      const count = density(start.length, start.window.count / e.scale);
      current().move(focalWindow(start.plot, start.length, count, focal, e.focalX));
    })
    .onFinalize(() => { if (mode === 'pinch') cancel(); });

  return {
    plot: Gesture.Simultaneous(hold, drag, pinch, doubleTap('plot')),
    price: axis('price'), time: axis('time'), cancel,
    isActive: () => active,
    enable(value: boolean) {
      active = value;
      if (!value) { cancel(); current().interrupt(); }
    },
    wheel(x: number, delta: number) {
      const { plot, window, length, move } = current();
      if (!active || !plot || !delta || x > plot.geometry.plotRight || !Number.isFinite(x)) return;
      cancel();
      const count = density(length, window.count * Math.exp(delta * 0.002));
      if (count === window.count) return;
      // Keep a clamped focal point reversible across wheel events at the same x.
      const time = window.focalX === x && window.centerTimeMs !== undefined
        ? window.centerTimeMs : plot.timeForX(x);
      move(focalWindow(plot, length, count, time, x));
    },
  };
}

export function usePriceInput(input: Omit<Input, 'reduced'>) {
  const reduced = useReducedMotion();
  const navigation = useContext(NavigationContext);
  const host = useRef<View>(null);
  const latest = useRef({ ...input, reduced });
  const gestures = useMemo(() => owner(() => latest.current), []);
  useLayoutEffect(() => { latest.current = { ...input, reduced }; });
  const width = input.plot?.geometry.width;
  const height = input.plot?.geometry.height;
  useLayoutEffect(() => {
    let foreground = !AppState.currentState || AppState.currentState === 'active';
    let focused = navigation?.isFocused() ?? true;
    const sync = () => gestures.enable(Boolean(width && height && foreground && focused));
    sync();
    const sub = AppState.addEventListener('change', state => { foreground = state === 'active'; sync(); });
    const blur = navigation?.addListener('blur', () => { focused = false; sync(); });
    const focus = navigation?.addListener('focus', () => { focused = true; sync(); });
    const node = Platform.OS === 'web' ? host.current as unknown as HTMLElement : null;
    function wheel(event: WheelEvent) {
      if (!node || !foreground || !focused) return;
      event.preventDefault();
      gestures.wheel(event.clientX - node.getBoundingClientRect().left, event.deltaY);
    }
    node?.addEventListener('wheel', wheel, { passive: false });
    return () => {
      gestures.enable(false);
      sub.remove();
      blur?.();
      focus?.();
      node?.removeEventListener('wheel', wheel);
    };
  }, [gestures, navigation, width, height]);
  return { gestures, host };
}
