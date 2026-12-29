import { useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { AppState, Platform, type View } from 'react-native';
import { SplitCapture } from './market-chart.split';
import { NavigationContext } from '@react-navigation/native';
import { Gesture } from 'react-native-gesture-handler';
import { hitDrawing, inside, type Box, type Region as DrawingRegion } from './market-chart.drawings';
import { runOnJS, useReducedMotion } from 'react-native-reanimated';
import type { MarketLayer, MarketLayerState } from './market-chart.types';
import { clamp } from './market-chart.viewport';
import { density, focalWindow, panWindow, type PriceProjection, type PriceWindow } from './price-chart.geometry';

const HOLD_MS = 320;

type Region = 'plot' | 'price' | 'time';
export interface DrawingInput {
  regions: DrawingRegion[];
  selected?: string;
  armed: boolean;
  box: Box;
  revision: string;
  tap: (x: number, y: number) => void;
  drag: (x: number, y: number, phase: 'start' | 'move' | 'end') => void;
  cancel: () => void;
}

// Fail on the UI thread before activation on a miss, so an enclosing scroll
// view can still win vertical movement. Keep the mutable owner on JS.
function drawingPan(input: DrawingInput | undefined, dispatch: (phase: 'start' | 'move' | 'end' | 'cancel', x: number, y: number) => void) {
  const { regions, selected, armed, box } = input ?? { regions: [], selected: undefined, armed: false, box: undefined };
  const pan = Gesture.Pan().minDistance(8).maxPointers(1);
  pan.onTouchesDown((e, manager) => {
    'worklet';
    const p = e.allTouches[0];
    if (!box || !p || !inside(box, p.x, p.y) || !(armed || hitDrawing(regions, selected, box, p.x, p.y))) manager.fail();
  });
  pan.onStart(e => { 'worklet'; runOnJS(dispatch)('start', e.x, e.y); });
  pan.onUpdate(e => { 'worklet'; runOnJS(dispatch)('move', e.x, e.y); });
  pan.onEnd((e, ok) => { 'worklet'; runOnJS(dispatch)(ok ? 'end' : 'cancel', e.x, e.y); });
  return pan;
}

interface Input {
  drawing?: DrawingInput;
  plot: PriceProjection | null;
  layer?: MarketLayer;
  layerState: MarketLayerState;
  bounds: { minimumVisibleCandles?: number; maximumVisibleCandles?: number };
  onPinch?: (count: number, time: number, x: number, phase: 'move' | 'settle') => string | undefined;
  cancelPinch: (requestId: string) => void;
  pinned?: boolean;
  firstTime: number;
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
  let mode: Region | 'tool' | 'edit' | 'pending' | 'inspect' | 'pinch' | 'idle' | 'decay' = 'idle';
  let start: Input | undefined;
  let origin = { x: 0, y: 0 };
  let focal = 0;
  let hit: string | null = null;
  let editId: string | null = null;
  let pinchEnd: { count: number; x: number } | undefined;
  let settled: { count: number; x: number } | undefined;
  let settle: ReturnType<typeof setTimeout> | undefined;
  // Only cancellation of this gesture needs its own issued ID. Snapshot owns
  // pending projection validity, including requests from earlier gestures.
  let pinchRequest: string | undefined;
  let originDx = 0;
  let previousDx: number | undefined;
  let candidate = false;
  let tapRevision: string | undefined;
  let moving = false;
  let holdEligible = false;
  let frame: number | undefined;
  let generation = 0;
  let enabled = true;
  const locks = new Set<string>();
  const active = () => enabled && !locks.size;

  function cancel(clear = true) {
    generation++;
    if (pinchRequest !== undefined) current().cancelPinch(pinchRequest);
    pinchRequest = undefined;
    if (mode === 'tool') start?.drawing?.cancel();
    candidate = false;
    tapRevision = undefined;
    hit = null;
    if (editId !== null) start?.layer?.cancel?.(editId);
    editId = null;
    if (settle !== undefined) clearTimeout(settle);
    settle = undefined;
    pinchEnd = undefined;
    settled = undefined;
    originDx = 0;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    if (previousDx !== undefined) current().lockAxis(null);
    previousDx = undefined;
    mode = 'idle';
    start = undefined;
    if (clear) current().inspect(null);
  }

  function begin(region: Region, x: number, y: number) {
    if (!active() || !current().plot || mode === 'edit' || mode === 'tool') return;
    if (region === 'plot' && (mode === 'pinch' || mode === 'price' || mode === 'time')) return;
    cancel();
    holdEligible = region === 'plot';
    origin = { x, y };
    start = current();
    mode = region === 'plot' ? 'pending' : region;
    if (region !== 'plot' || !start.plot) return;
    const d = start.drawing;
    tapRevision = d?.revision;
    const builtin = d && hitDrawing(d.regions, d.selected, d.box, x, y);
    const layer = start.layer?.edit ? start.layer : undefined;
    // Handles outrank all bodies. Within a tier, the injected layer is
    // painted on top, then built-ins in reverse paint order.
    hit = layer?.hitHandle?.(start.plot, x, y) ?? null;
    if (hit === null && (!builtin || builtin.index < 0)) hit = layer?.hitTest?.(start.plot, x, y) ?? null;
    candidate = hit === null && !!d && (!!builtin || (d.armed && inside(d.box, x, y)));
  }

  function pan(dx: number) {
    if (!start?.plot) return false;
    if (dx === previousDx) return moving;
    if (previousDx === undefined) current().lockAxis(start.plot.geometry.width - start.plot.geometry.plotRight);
    // A prepend changes the clamping boundary while the finger may still be down.
    if ((start.firstTime !== current().firstTime || start.length !== current().length) && current().plot) {
      originDx = previousDx ?? 0;
      start = current();
    }
    previousDx = dx;
    if (!start.plot) return false;
    dx -= originDx;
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
      const d = current().drawing;
      if (region === 'plot' && (d?.armed || d?.selected || candidate || mode === 'tool')) return;
      if (active() && success && mode !== 'edit' && mode !== 'pinch') {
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
          const count = density(start.length, start.window.count * Math.exp(-e.translationX / 160), start.bounds);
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
  // Keep movement alone from activating the delayed recognizer.
  const hold = Gesture.Pan().runOnJS(true).activateAfterLongPress(HOLD_MS).minDistance(100000).maxPointers(1);
  hold.onBegin(e => begin('plot', e.x, e.y))
    .onTouchesMove(e => {
      const t = e.allTouches[0];
      if (!candidate && t && mode === 'pending' && Math.hypot(t.x - origin.x, t.y - origin.y) >= 8) {
        mode = Math.abs(t.x - origin.x) > Math.abs(t.y - origin.y) ? 'plot' : 'idle';
      }
    })
    .onStart(e => {
      if (candidate || !holdEligible || mode !== 'pending' || !start?.plot || Math.hypot(e.x - origin.x, e.y - origin.y) >= 8) return;
      if (activateEdit()) { holdOwnsEdit = true; return; }
      mode = 'inspect';
      current().inspect(start.plot.nearest(e.x));
    })
    .onUpdate(e => {
      const { plot, inspect } = current();
      if (mode === 'edit' && holdOwnsEdit) edit(e.x, e.y, 'move');
      if (mode === 'inspect' && plot) inspect(plot.nearest(e.x));
    })
    .onEnd((e, success) => { if (holdOwnsEdit) finishEdit(e.x, e.y, success); })
    .onFinalize(() => {
      if (holdOwnsEdit && mode === 'edit') cancel();
      holdEligible = false;
      if (mode === 'inspect') cancel(!current().pinned);
    });

  // Android resets translation at activation. Local x retains the distance to touch-down.
  function translation(e: { x: number; translationX: number }) {
    return Number.isFinite(e.x) ? e.x - origin.x : e.translationX;
  }
  const drag = Gesture.Pan().runOnJS(true).activeOffsetX([-8, 8]).failOffsetY([-8, 8]);
  drag.onStart(() => {
    if (!candidate && (mode === 'pending' || mode === 'plot') && !activateEdit()) mode = 'plot';
  })
    .onUpdate(e => {
      if (mode === 'edit' && !holdOwnsEdit) edit(e.x, e.y, 'move');
      else if (mode === 'plot') pan(translation(e));
    })
    .onEnd((e, success) => {
      if (!holdOwnsEdit) finishEdit(e.x, e.y, success);
      if (mode === 'plot') {
        if (success) release(translation(e), e.velocityX);
        else cancel();
      }
    })
    .onFinalize(() => { if (!candidate && (mode === 'pending' || mode === 'plot' || (mode === 'edit' && !holdOwnsEdit))) cancel(); });

  function settlePinch() {
    if (mode !== 'pinch' || !pinchEnd) return;
    settled = pinchEnd;
    pinchRequest = current().onPinch?.(pinchEnd.count, focal, pinchEnd.x, 'settle');
    pinchEnd = undefined;
  }
  const pinch = Gesture.Pinch().runOnJS(true);
  pinch.onTouchesDown(e => {
      if (e.numberOfTouches !== 2 || e.allTouches.length < 2 || mode === 'price' || mode === 'time' || !active() || !current().plot) return;
      if (mode !== 'tool' && current().drawing?.armed) current().drawing?.cancel();
      cancel();
      start = current();
      mode = 'pinch';
      focal = start.plot!.timeForX((e.allTouches[0].x + e.allTouches[1].x) / 2);
    })
    .onUpdate(e => {
      if (mode !== 'pinch' || !start?.plot || e.numberOfPointers < 2 || !Number.isFinite(e.focalX) || !(e.scale > 0)) return;
      const requested = start.window.count / e.scale;
      const previous = pinchEnd ?? settled;
      if (previous?.count === requested && previous.x === e.focalX) return;
      current().onPinch?.(requested, focal, e.focalX, 'move');
      pinchEnd = { count: requested, x: e.focalX };
      // Stationary fingers must not leave an eligible split waiting for another event.
      if (current().onPinch) {
        if (settle !== undefined) clearTimeout(settle);
        const id = generation;
        const pending = pinchEnd;
        settle = setTimeout(() => {
          if (id === generation && pending === pinchEnd) settlePinch();
        }, 120);
      }
      const count = density(start.length, pinchEnd.count, start.bounds);
      current().move(focalWindow(start.plot, start.length, count, focal, e.focalX));
    })
    .onFinalize((_, success) => {
      if (mode !== 'pinch') return;
      if (success) {
        settlePinch();
        // A successful release hands the settled request over to the host.
        pinchRequest = undefined;
      }
      cancel();
    });

  function edit(x: number, y: number, phase: 'start' | 'move' | 'end') {
    const plot = current().plot;
    if (mode !== 'edit' || editId === null || !plot || !Number.isFinite(x) || !Number.isFinite(y)) return;
    current().layer?.edit?.(editId, { timeMs: plot.timeForX(x), value: plot.valueForY(y) }, phase, current().layerState);
  }
  // A hit is only a candidate until a native pan enters ACTIVE.
  let holdOwnsEdit = false;
  function activateEdit() {
    if (hit === null || !current().layer?.edit) return false;
    holdOwnsEdit = false;
    editId = hit;
    mode = 'edit';
    edit(origin.x, origin.y, 'start');
    return true;
  }
  function finishEdit(x: number, y: number, success: boolean) {
    if (mode !== 'edit') return;
    if (success) {
      edit(x, y, 'end');
      editId = null;
    }
    cancel();
  }

  const tap = Gesture.Tap().runOnJS(true).maxDuration(HOLD_MS - 1).maxDistance(8);
  tap.onBegin(() => { if (active()) tapRevision = current().drawing?.revision; });
  tap.onEnd((e, success) => {
    const d = current().drawing;
    if (success && active() && d && tapRevision === d.revision && hit === null && mode !== 'pinch' && mode !== 'tool' && mode !== 'edit') {
      cancel();
      d.tap(e.x, e.y);
    }
  });
  function dispatch(phase: 'start' | 'move' | 'end' | 'cancel', x: number, y: number) {
    if (!candidate || !active() || !start?.drawing) return;
    if (phase === 'start' && mode === 'pending') {
      mode = 'tool';
      start.drawing.drag(origin.x, origin.y, 'start');
    }
    if (mode !== 'tool') return;
    if (phase === 'move' || phase === 'end') current().drawing?.drag(x, y, phase);
    if (phase === 'end') mode = 'idle';
    if (phase === 'end' || phase === 'cancel') cancel();
  }
  const resetPlot = doubleTap('plot');
  return {
    plot: Gesture.Simultaneous(hold, drag, pinch, resetPlot),
    withDrawing: (d: DrawingInput) => Gesture.Simultaneous(hold, drag, pinch, resetPlot, tap, drawingPan(d, dispatch)),
    drawingActive: () => candidate || tapRevision !== undefined,
    price: axis('price'), time: axis('time'), cancel,
    isActive: active,
    isEnabled: () => enabled,
    capture(key: string, held: boolean, clear = true) {
      if (held) {
        locks.add(key);
        cancel(clear);
      } else locks.delete(key);
    },
    editing: () => editId ?? hit,
    enable(value: boolean) {
      enabled = value;
      if (!value) {
        locks.delete('annotation');
        locks.delete('overlay');
        locks.delete('toolbar');
        cancel();
        current().interrupt();
      }
    },
    wheel(x: number, delta: number) {
      const { plot, window, length, move } = current();
      if (!active() || !plot || !delta || x > plot.geometry.plotRight || !Number.isFinite(x)) return;
      cancel();
      const count = density(length, window.count * Math.exp(delta * 0.002), current().bounds);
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
  useLayoutEffect(() => {
    if (gestures.drawingActive() && latest.current.drawing?.revision !== input.drawing?.revision) gestures.cancel();
    const id = gestures.editing();
    const previous = latest.current.layerState;
    if (id !== null && (!input.layer?.edit || (!input.layer.hitTest && !input.layer.hitHandle) ||
      (previous.onDrawingsChange && !input.layerState.onDrawingsChange) ||
      (previous.drawings?.some(d => d.id === id) && !input.layerState.drawings?.some(d => d.id === id)))) {
      gestures.cancel();
    }
    latest.current = { ...input, reduced };
  });
  const capture = useContext(SplitCapture);
  useLayoutEffect(() => {
    const change = (held: boolean) => gestures.capture('split', held);
    change(!!capture?.active);
    capture?.listeners.add(change);
    return () => { capture?.listeners.delete(change); };
  }, [capture, gestures]);
  const ready = !!input.plot;
  useLayoutEffect(() => {
    let foreground = !AppState.currentState || AppState.currentState === 'active';
    let focused = navigation?.isFocused() ?? true;
    const sync = () => gestures.enable(Boolean(ready && foreground && focused));
    sync();
    const sub = AppState.addEventListener('change', state => { foreground = state === 'active'; sync(); });
    const blur = navigation?.addListener('blur', () => { focused = false; sync(); });
    const focus = navigation?.addListener('focus', () => { focused = true; sync(); });
    const node = Platform.OS === 'web' ? host.current as unknown as HTMLElement : null;
    function wheel(event: WheelEvent) {
      if (!node || !foreground || !focused || !gestures.isActive()) return;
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
  }, [gestures, navigation, ready]);
  return { gestures, plotGesture: input.drawing ? gestures.withDrawing(input.drawing) : gestures.plot, host, releaseDivider: capture?.release };
}
