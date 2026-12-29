import { useLayoutEffect, useRef, useId, useMemo, useState, type ReactNode } from 'react';
import { GestureDetector } from 'react-native-gesture-handler';
import { Action, levelColor, PriceToolbar } from './price-chart.controls';
import { validLevels, levelLayout } from './market-chart.levels';
import { equivalentInterval, validIntervals, pinchTarget } from './market-chart.interval';
import { createMarketChartAnnotationLayouts, nextAnnotationInLayout } from './market-chart.annotations';
import { useStudies, StudyLayer, type Studies } from './price-chart.studies';
import { useDrawings } from './price-chart.drawings';
import { usePriceInput } from './price-chart.input';
import { buildMarketChartAccessibilityValue } from './market-chart.accessibility';
import { clamp, findCandleIndexByTime } from './market-chart.viewport';
import { type AccessibilityActionEvent, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Line, Path, Rect, Text as Label } from 'react-native-svg';

import { buildCandlestickPaths, buildVolumePaths, createPriceTicks, xForCandleIndex } from './market-chart.geometry';
import { normalizeMarketCandles, normalizeMarketPoints } from './market-chart.normalization';
import { tokens } from '@/theme/tokens';
import type { IntervalIntent, LevelVisibility, MarketDrawing, MarketSample, MarketLevel, MarketLayerState, MarketChartViewport, PriceChartProps, MarketChartV2Props } from './market-chart.types';
import { closestSampleTime, panWindow, sampleValue, visibleLine, density, inspectionTime, openingWindow, priceGeometry, resolveWindow, zoomCount, type PriceWindow } from './price-chart.geometry';

const { colors } = tokens;

export type { PriceChartProps } from './market-chart.types';

export function priceProps(props: MarketChartV2Props): PriceChartProps {
  return 'series' in props ? props : { ...props, series: { kind: 'candles', data: props.candles } };
}

export interface PriceControls {
  readonly zoomIn?: () => void;
  readonly zoomOut?: () => void;
  readonly reset: () => void;
  readonly interval?: (id: string) => void;
  readonly history: () => void;
}

type PlotProps = PriceChartProps & { readonly panel?: boolean; readonly renderControls?: (controls: PriceControls) => ReactNode };

export function PriceChartPanel(props: PriceChartProps) {
  return <View style={props.fitContainer ? { ...styles.card, flexGrow: 1 } : styles.card}><PriceChartPlot {...props} panel /></View>;
}

export function PriceChartPlot(props: PlotProps) {
  return <MarketPlot key={props.marketKey} {...props} />;
}

function MarketPlot(props: PlotProps) {
  const [localDrawings, setDrawings] = useState<readonly MarketDrawing[]>([]);
  const [visibility, setVisibility] = useState<LevelVisibility>({});
  const { series, status, onRetry, marketKey, seriesKey } = props;
  // Keep measured bounds during an atomic same-market interval swap.
  const [surface, setSurface] = useState({ marketKey: '', width: 0, height: 0 });
  const samples = useMemo(() => series.kind === 'points' ? normalizeMarketPoints(series.data).points
    : normalizeMarketCandles(series.data).candles, [series.kind, series.data]);
  const studies = useStudies(props, samples);
  const available = !!marketKey.trim() && !!seriesKey.trim() && samples.length > 0 && status?.kind !== 'empty';
  const message = status?.kind === 'loading' ? status.accessibilityLabel ?? 'Loading chart'
    : status?.kind === 'error' || status?.kind === 'empty' ? status.title
    : available ? null : 'No chart data';

  return (
    <>
      {available && <Snapshot key={JSON.stringify([marketKey, seriesKey, series.kind])} {...props} data={samples}
        tools={studies} studies={studies.records} onStudiesChange={studies.change}
        drawings={props.drawings ?? (props.allowedDrawingKinds?.length ? localDrawings : undefined)}
        onDrawingsChange={props.drawings !== undefined || !props.allowedDrawingKinds?.length ? props.onDrawingsChange : next => {
          setDrawings(next);
          props.onDrawingsChange?.(next);
        }}
        transition={surface.marketKey === marketKey ? props.transition : undefined}
        levelVisibility={props.levelVisibility ?? visibility}
        onLevelVisibilityChange={props.levelVisibility !== undefined ? props.onLevelVisibilityChange : next => {
          setVisibility(next);
          props.onLevelVisibilityChange?.(next);
        }}
        surface={surface.marketKey === marketKey && props.transition ? surface : undefined}
        onMeasure={(width, height) => setSurface({ marketKey, width, height })} />}
      {message !== null && (
        <View style={[styles.message, !available && { minHeight: props.height ?? 360 }]}>
          <Text accessibilityLiveRegion="polite" style={styles.title}>{message}</Text>
          {(status?.kind === 'error' || status?.kind === 'empty') && status.description &&
            <Text style={styles.description}>{status.description}</Text>}
          {status?.kind === 'error' && onRetry &&
            <Action label={status.retryLabel ?? 'Retry'} text={status.retryLabel ?? 'Retry'} press={onRetry} />}
        </View>
      )}
    </>
  );
}

const adjustments = [{ name: 'increment' }, { name: 'decrement' }, { name: 'activate', label: 'Reset scale' }];

function direction(row: MarketSample) {
  if ('value' in row) return '';
  return row.close === row.open ? 'flat' : row.close > row.open ? 'up' : 'down';
}

function Snapshot(props: PlotProps & {
  tools: Studies;
  data: readonly MarketSample[];
  surface?: { width: number; height: number };
  onMeasure: (width: number, height: number) => void;
}) {
  const { data, initialRange, initialVisibleCandles, renderControls, height = 360 } = props;
  const intervals = useMemo(() => validIntervals(props.intervals), [props.intervals]);
  const active = intervals.find(i => i.id === props.activeIntervalId);
  const levels = useMemo(() => validLevels(props.levels), [props.levels]);
  const shown = useMemo(() => levels.filter(l => props.levelVisibility?.[l.id] !== false), [levels, props.levelVisibility]);
  const scope = useId();
  const requestNumber = useRef(0);
  const pendingIntent = useRef<IntervalIntent | null>(null);
  useLayoutEffect(() => {
    if (props.pendingInterval !== undefined) pendingIntent.current = props.pendingInterval;
  }, [props.pendingInterval]);
  const bounds = { minimumVisibleCandles: props.minimumVisibleCandles,
    maximumVisibleCandles: props.maximumVisibleCandles ?? Math.max(34, initialVisibleCandles || 0) };
  const openingCount = Math.min(data.length, Math.max(1, Math.floor(
    initialVisibleCandles && Number.isFinite(initialVisibleCandles) && initialVisibleCandles > 0 ? initialVisibleCandles : 34)));
  const configured = props.minimumVisibleCandles || props.maximumVisibleCandles
    ? density(data.length, openingCount, bounds) : openingCount;
  const [window, setWindow] = useState<PriceWindow>(() => {
    const transition = props.transition;
    if (active && transition?.marketKey === props.marketKey && transition.targetId === active.id &&
      transition.seriesKey !== props.seriesKey && Number.isFinite(transition.focalTimeMs) &&
      transition.relativeX >= 0 && transition.relativeX <= 1 && transition.visibleDurationMs > 0) {
      const count = transition.reason === 'pinch'
        ? density(data.length, transition.visibleDurationMs / active.durationMs, bounds)
        : configured;
      if (transition.atLiveEdge || transition.reason === 'reset') return { count, endTimeMs: null };
      return { count, endTimeMs: transition.focalTimeMs, centerTimeMs: transition.focalTimeMs, relativeX: transition.relativeX };
    }
    const { start, end } = openingWindow(data, initialRange, configured);
    const count = Math.floor(density(data.length, end - start, {
      minimumVisibleCandles: props.minimumVisibleCandles ?? 1,
      maximumVisibleCandles: props.maximumVisibleCandles ?? data.length,
    }));
    const last = Math.max(end, count);
    return { count, endTimeMs: last === data.length ? null : data[last - 1].timeMs };
  });

  const [scale, setScale] = useState(1);
  const [selectedTime, selectTime] = useState<number | null>(null);
  const selectedIndex = findCandleIndexByTime(data, selectedTime);
  const [opening] = useState(() => ({
    count: props.transition ? configured : window.count,
    latest: data[data.length - 1].timeMs,
  }));
  const [focus, setFocus] = useState('');
  const [pressed, setPressed] = useState('');
  const previous = useRef<MarketSample | null>(null);
  const callback = useRef(props);

  function inspect(index: number | null) {
    const next = index === null ? null : data[index];
    const last = previous.current;
    if (last === next || (last && next && last.timeMs === next.timeMs && (
      'value' in last && 'value' in next ? last.value === next.value :
        'open' in last && 'open' in next && last.open === next.open && last.close === next.close &&
          last.high === next.high && last.low === next.low && last.volume === next.volume
    ))) return;
    previous.current = next;
    selectTime(next?.timeMs ?? null);
    if (props.series.kind === 'points') {
      callback.current.onPointSelectionChange?.(next && 'value' in next && index !== null ? { ...next, index } : null);
    } else {
      callback.current.onSelectionChange?.({ candle: next && 'open' in next ? next : null, candleIndex: index });
    }
  }

  useLayoutEffect(() => {
    callback.current = props;
    if (selectedTime !== null && previous.current) inspect(selectedIndex);
  }, [data, selectedTime, selectedIndex, props]);
  const [axisLock, lockAxis] = useState<number | null>(null);
  const [size, setSize] = useState(props.surface ?? { width: 0, height: 0 });
  const { fontScale } = useWindowDimensions();
  const font = 11 * fontScale;
  const [unit, setUnit] = useState(0);
  const charWidth = unit || font * 0.62;
  const format = props.formatAxisPrice ?? props.formatPrice;
  // Measure a monospace run once per font scale. The first projection estimates
  // the price domain before allocating the final label column.
  const tickCount = Math.max(2, Math.min(9, Math.floor(size.height / (font * 3.5))));
  const lower = !!props.tools.lower;
  const plot = useMemo(() => {
    if (!(height > 0 && size.width > 0 && size.height > 0)) return null;
    const viewport = resolveWindow(data, window);
    const project = (axis: number) => priceGeometry(data, viewport, size.width, size.height, axis,
      font, props.layers?.currentPrice === false ? null : props.liveQuote, window.centerTimeMs, scale, window.focalX,
      { lower, volumes: props.tools.volumes, includePrices: props.includePrices, relativeX: window.relativeX, levels: shown.map(l => l.value) });
    if (axisLock !== null) return project(Math.min(axisLock, size.width * 0.56));
    const estimate = project(48);
    if (!estimate) return null;
    const labels = createPriceTicks(estimate.geometry, tickCount).map(t => format(t.value));
    if (estimate.live !== null) labels.push(props.formatPrice(estimate.live));
    for (const level of shown) labels.push('↑ ' + props.formatPrice(level.value));
    const measured = Math.ceil(Math.max(...labels.map(s => s.length)) * charWidth) + 14;
    const axis = Math.max(48, Math.min(size.width * 0.56, measured));
    return axis === 48 ? estimate : project(axis);
  }, [lower, props.tools.volumes, data, height, size, window, scale, font, shown, props.includePrices, props.layers?.currentPrice, props.liveQuote, props.formatPrice, format, axisLock, tickCount, charWidth]);
  const center = plot && plot.timeForX((plot.geometry.plotLeft + plot.geometry.plotRight) / 2);
  const lastData = useRef(data);
  // A supplied historical range has no pixel midpoint until the first valid layout.
  useLayoutEffect(() => {
    const anchor = window.centerTimeMs;
    const removed = anchor !== undefined && data !== lastData.current &&
      findCandleIndexByTime(lastData.current, anchor) !== null && findCandleIndexByTime(data, anchor) === null;
    lastData.current = data;
    if (removed && anchor !== undefined) {
      const nearest = closestSampleTime(data, anchor);
      setWindow({ ...window, count: Math.min(window.count, data.length), endTimeMs: nearest, centerTimeMs: nearest });
    } else if (window.count > data.length) {
      setWindow({ ...window, count: data.length });
    } else if (window.centerTimeMs !== undefined && (window.centerTimeMs < data[0].timeMs ||
      window.centerTimeMs > data[data.length - 1].timeMs) && center !== null) {
      const clamped = clamp(window.centerTimeMs, data[0].timeMs, data[data.length - 1].timeMs);
      setWindow({ ...window, endTimeMs: clamped, centerTimeMs: clamped });
    } else if (window.endTimeMs !== null && window.centerTimeMs === undefined && center !== null) {
      setWindow({ ...window, centerTimeMs: center });
    }
  }, [window, center, data]);


  function anchored(count: number): PriceWindow {
    return window.endTimeMs === null || center === null ? { count, endTimeMs: null }
      : { count, endTimeMs: center, centerTimeMs: center };
  }

  function request(id: string, reason: 'select' | 'pinch' | 'reset', count = window.count, time = center,
    x?: number, phase: 'move' | 'settle' = 'settle') {
    if ((!gestures.isEnabled() && reason !== 'reset') || !active || !props.onIntervalRequest || !intervals.some(i => i.id === id)) return;
    if (id === active.id) {
      pendingIntent.current = null;
      props.onCancelInterval?.();
      return;
    }
    const pending = pendingIntent.current;
    if (!plot && reason !== 'reset') return;
    const g = plot?.geometry;
    const live = reason === 'reset' || (reason === 'select' && selectedTime === null && window.endTimeMs === null);
    const focalTimeMs = live ? data[data.length - 1].timeMs : time;
    if (focalTimeMs === null || !Number.isFinite(focalTimeMs)) return;
    const relativeX = g && plot ? clamp(((x ?? plot.xForTime(focalTimeMs)) - g.plotLeft) / g.plotWidth, 0, 1) : 1;
    const projection = {
      marketKey: props.marketKey, seriesKey: props.seriesKey, targetId: id,
      focalTimeMs, relativeX, reason,
      visibleDurationMs: count * active.durationMs, atLiveEdge: live,
    };
    if (pending && reason !== 'reset' && equivalentInterval(pending, projection)) return;
    if (phase === 'move') {
      if (pending?.reason === 'pinch') cancelPinch(pending.requestId);
      return;
    }
    const intent = Object.freeze({ ...projection, requestId: scope + '-' + ++requestNumber.current });
    pendingIntent.current = intent;
    props.onIntervalRequest(intent);
    return intent.requestId;
  }

  function cancelPinch(requestId: string) {
    const pending = pendingIntent.current;
    if (pending?.reason !== 'pinch' || pending.requestId !== requestId) return;
    pendingIntent.current = null;
    props.onCancelInterval?.(requestId);
  }

  useLayoutEffect(() => {
    const pending = pendingIntent.current;
    if (pending?.reason !== 'pinch') return;
    const eligible = active && props.onIntervalRequest && pinchTarget(intervals, props.autoIntervalIds,
      active.id, props.ceilingIntervalId ?? active.id, pending.visibleDurationMs, initialVisibleCandles);
    if (eligible?.id !== pending.targetId) cancelPinch(pending.requestId);
  }, [active, intervals, props.autoIntervalIds, props.ceilingIntervalId, props.onIntervalRequest,
    props.pendingInterval, initialVisibleCandles]);

  const drawings = useDrawings(props, plot);
  function reset(region: 'plot' | 'price' | 'time') {
    if (region === 'plot') {
      drawings.done();
      pendingIntent.current = null;
      requestedPage.current = null;
      releaseDivider?.();
      props.onResetRequests?.();
      props.onCancelInterval?.();
      const target = props.startingIntervalId;
      if (active && target && target !== active.id && props.onIntervalRequest && intervals.some(i => i.id === target)) {
        request(target, 'reset');
        return;
      }
    }
    if (region !== 'time') setScale(1);
    if (region === 'time') setWindow(anchored(Math.min(data.length, opening.count)));
    if (region === 'plot') {
      // A historical range seeds this snapshot. After the live edge advances,
      // return to the live opening count rather than replaying that old range.
      const count = data[data.length - 1].timeMs > opening.latest
        ? configured
        : Math.min(data.length, opening.count);
      setWindow({ count, endTimeMs: null });
    }
  }

  const pending = useRef<{ frame: number; event: MarketChartViewport } | null>(null);
  function discardNotification() {
    if (pending.current) cancelAnimationFrame(pending.current.frame);
    pending.current = null;
  }
  const layerState: MarketLayerState = {
    drawings: props.drawings, studies: props.studies,
    onDrawingsChange: props.onDrawingsChange, onStudiesChange: props.onStudiesChange,
  };
  const { gestures, plotGesture, host, releaseDivider } = usePriceInput({
    drawing: drawings.input,
    interrupt: () => { discardNotification(); drawings.done(); }, lockAxis, plot, window, length: data.length, bounds,
    layerState, layer: props.layer, firstTime: data[0].timeMs, pinned: props.clearInspectionOnRelease === false,
    cancelPinch,
    onPinch: props.autoIntervalIds && props.onIntervalRequest ? (count, time, x, phase) => {
      if (!active) return;
      const pending = pendingIntent.current;
      // Reconcile immediately across gesture boundaries. Only issuance waits
      // for settlement, and a pinch cannot supersede an explicit choice.
      if (pending && pending.reason !== 'pinch') return;
      if (!pending && phase === 'move') return;
      const target = pinchTarget(intervals, props.autoIntervalIds, active.id,
        props.ceilingIntervalId ?? active.id, count * active.durationMs, initialVisibleCandles);
      if (target) return request(target.id, 'pinch', count, time, x, phase);
      if (pending?.reason === 'pinch') cancelPinch(pending.requestId);
    } : undefined,
    scale, move: setWindow, magnify: setScale, inspect, reset,
  });

  const g = plot?.geometry;
  const signal = useRef(props.resetSignal);
  useLayoutEffect(() => {
    if (signal.current === props.resetSignal) return;
    signal.current = props.resetSignal;
    gestures.cancel();
    reset('plot');
  }, [props.resetSignal]);

  function history() {
    gestures.cancel();
    requestOlder();
    const last = data[Math.min(data.length, Math.ceil(window.count)) - 1];
    setWindow({ count: window.count, endTimeMs: last.timeMs });
  }
  const historySignal = useRef(props.historySignal);
  useLayoutEffect(() => {
    if (historySignal.current === props.historySignal) return;
    historySignal.current = props.historySignal;
    history();
  }, [props.historySignal]);

  const nearHistory = useRef(false);
  const previousWindow = useRef(window);
  const requestedPage = useRef<string | number | null>(null);
  const cursor = props.historyCursor ?? data[0].timeMs;
  function requestOlder() {
    if (!props.hasMoreHistory || !props.onLoadMoreHistory || props.isLoadingHistory ||
      requestedPage.current === cursor) return;
    requestedPage.current = cursor;
    props.onLoadMoreHistory();
  }
  useLayoutEffect(() => {
    if (!props.hasMoreHistory) requestedPage.current = null;
    if (!g) return;
    const near = g.visibleStartIndex <= (props.historyLoadThreshold ?? 30);
    const crossing = near && !nearHistory.current && previousWindow.current !== window && window.endTimeMs !== null;
    previousWindow.current = window;
    nearHistory.current = near;
    if (crossing) requestOlder();
  }, [cursor, window, props.hasMoreHistory, props.isLoadingHistory, props.historyLoadThreshold, props.onLoadMoreHistory, g]);

  const viewportListener = useRef(props.onViewportChange);
  const sent = useRef('');
  useLayoutEffect(() => {
    viewportListener.current = props.onViewportChange;
    if (!g || !gestures.isEnabled() || !props.onViewportChange) {
      discardNotification();
      return;
    }
    const { visibleStartIndex, visibleEndIndex } = g;
    const event = {
      visibleStartIndex, visibleEndIndex, atLiveEdge: window.endTimeMs === null,
      startTimeMs: data[visibleStartIndex].timeMs, endTimeMs: data[visibleEndIndex].timeMs,
    };
    if (JSON.stringify(event) === sent.current) return discardNotification();
    if (pending.current) {
      pending.current.event = event;
      return;
    }
    const frame = requestAnimationFrame(() => {
      if (pending.current?.frame !== frame) return;
      const latest = pending.current.event;
      pending.current = null;
      sent.current = JSON.stringify(latest);
      viewportListener.current?.(latest);
    });
    pending.current = { frame, event };
  }, [data, g, gestures, props.onViewportChange, window.endTimeMs]);

  function action(region: 'plot' | 'price' | 'time', name: string) {
    if (!g || !gestures.isActive()) return;
    gestures.cancel(region !== 'plot' || name === 'clear' || name === 'reset');
    if (name === 'reset' || (region !== 'plot' && name === 'activate')) return reset(region);
    if (region === 'plot') {
      if (name === 'clear') return;
      if ((name === 'older' || name === 'newer') && plot) {
        gestures.cancel();
        setWindow(panWindow(plot, window.count, data.length, g.plotWidth * (name === 'older' ? 0.7 : -0.7)));
        return;
      }
      const step = name === 'previous' ? -1 : name === 'next' ? 1 : 0;
      inspect(clamp((selectedIndex ?? g.visibleEndIndex) + step, g.visibleStartIndex, g.visibleEndIndex));
    } else if (region === 'price') {
      setScale(clamp(scale * (name === 'increment' ? 1.25 : 0.8), 0.25, 8));
    } else {
      setWindow(anchored(density(data.length, window.count * (name === 'increment' ? 0.8 : 1.25), bounds)));
    }
  }

  useLayoutEffect(() => {
    if (!props.overlay) gestures.capture('overlay', false);
    if (!props.annotations?.length || !props.onAnnotationSelectionChange || props.layers?.annotations === false) {
      gestures.capture('annotation', false);
    }
  }, [gestures, props.overlay, props.annotations, props.onAnnotationSelectionChange, props.layers?.annotations]);

  function captureProps(key: string) {
    return {
      onTouchStart: () => gestures.capture(key, true, key !== 'toolbar'),
      onTouchEnd: () => gestures.capture(key, false),
      onTouchCancel: () => gestures.capture(key, false),
    };
  }
  function regionProps(region: 'plot' | 'price' | 'time') {
    return {
      accessible: true, focusable: true, tabIndex: 0 as const,
      onFocus: () => setFocus(region), onBlur: () => setFocus(''),
      onTouchStart: () => setPressed(region), onTouchEnd: () => setPressed(''), onTouchCancel: () => setPressed(''),
      onAccessibilityAction: (event: AccessibilityActionEvent) => action(region, event.nativeEvent.actionName),
    };
  }
  function feedback(region: string) {
    return [focus === region && styles.outline, pressed === region && focus !== region && region !== 'plot' && styles.adjusting];
  }
  const selected = selectedIndex === null ? null : data[selectedIndex];
  const stamp = props.formatInspectionTime ?? inspectionTime;
  const points = props.series.kind === 'points';
  const description = selected && 'value' in selected ? stamp(selected.timeMs) + ', Value ' + props.formatPrice(selected.value)
    : buildMarketChartAccessibilityValue(selected, props.formatPrice, stamp, props.formatVolume);
  const primary = selected ? sampleValue(selected) : plot?.live;
  const primaryY = primary != null && plot ? plot.yForValue(primary) : null;
  const edgeDescription = g && primaryY !== null
    ? primaryY < 0 ? ', above chart' : primaryY > g.volumeBottom ? ', below chart' : '' : '';
  const summary = g && [
    props.accessibilityLabel,
    description ?? [props.formatTime(data[g.visibleStartIndex].timeMs), props.formatTime(data[g.visibleEndIndex].timeMs),
      (points ? 'Value ' : 'Close ') + props.formatPrice(sampleValue(data[g.visibleEndIndex]))].join(', '),
  ].join(', ') + ' ' + direction(selected ?? data[g.visibleEndIndex]) +
    (!selected && plot && plot.live !== null ? ', Live ' + props.formatPrice(plot.live) : '') + edgeDescription;
  function zoom(direction: 'in' | 'out') {
    if (zoomCount(data.length, Math.min(data.length, window.count), direction, bounds) === undefined) return undefined;
    return () => {
      gestures.cancel();
      setWindow(previous => {
        const count = zoomCount(data.length, Math.min(data.length, previous.count), direction, bounds);
        if (count === undefined) return previous;
        if (previous.endTimeMs === null) return { count, endTimeMs: null };
        return { ...previous, count, focalX: undefined, relativeX: undefined, centerTimeMs: center ?? previous.centerTimeMs };
      });
    };
  }

  const controls: PriceControls = {
    zoomOut: zoom('out'), zoomIn: zoom('in'),
    reset: () => { gestures.cancel(); reset('plot'); },
    interval: active && props.onIntervalRequest ? id => { request(id, 'select', window.count, selectedTime ?? center); gestures.cancel(); } : undefined,
    history,
  };

  return (
    <>
      <View style={props.fitContainer && height > 0
        ? { flexGrow: 1, minHeight: 160, backgroundColor: colors.walletCore }
        : { height, backgroundColor: colors.walletCore }} onLayout={event => {
        const { width, height } = event.nativeEvent.layout;
        if (window.focalX !== undefined && center !== null && (size.width !== width || size.height !== height)) setWindow(anchored(window.count));
        setSize({ width, height });
        props.onMeasure(width, height);
      }}>
        <Text accessible={false} allowFontScaling={false}
          style={{ position: 'absolute', opacity: 0, fontFamily: 'monospace', fontSize: font }}
          onLayout={e => setUnit(e.nativeEvent.layout.width / 6)}>012345</Text>

        {plot && g && <>
          <Drawing {...props} shapes={drawings.choices.length ? drawings.content : undefined} layerState={layerState}
            guides={shown} plot={plot} selected={selected} stamp={stamp} font={font} charWidth={charWidth} tickCount={tickCount} />
          <GestureDetector gesture={plotGesture}>
            <View ref={host} {...regionProps('plot')} accessibilityRole="image" accessibilityLabel={summary}
              accessibilityActions={[{ name: 'older', label: 'Earlier history' }, { name: 'newer', label: 'Later history' },
                { name: 'activate', label: points ? 'Inspect point' : 'Inspect candle' }, { name: 'previous', label: points ? 'Previous point' : 'Previous candle' },
                { name: 'next', label: points ? 'Next point' : 'Next candle' }, { name: 'clear', label: 'Clear inspection' }, { name: 'reset', label: 'Reset chart' }]}
              style={[styles.hit, { width: g.plotRight, height: plot.axisTop }, ...feedback('plot')]} />
          </GestureDetector>
          <GestureDetector gesture={gestures.price}>
            <View {...regionProps('price')} accessibilityRole="adjustable" accessibilityLabel="Price scale"
              accessibilityValue={{ text: Math.round(scale * 100) + '%' }}
              accessibilityActions={adjustments}
              style={[styles.hit, { left: g.plotRight, right: 0, height: plot.axisTop }, ...feedback('price')]} />
          </GestureDetector>
          <GestureDetector gesture={gestures.time}>
            <View {...regionProps('time')} accessibilityRole="adjustable" accessibilityLabel="Time scale"
              accessibilityValue={{ text: window.count.toFixed(1) + (points ? ' points' : ' candles') }}
              accessibilityActions={adjustments}
              style={[styles.hit, { top: plot.axisTop, right: 0, bottom: 0 }, ...feedback('time')]} />
          </GestureDetector>
          {props.layers?.annotations !== false && props.annotations &&
            createMarketChartAnnotationLayouts(props.annotations, data, g, props.annotationStyle).map(mark => {
              const next = nextAnnotationInLayout(mark, props.selectedAnnotationId);
              const active = mark.annotations.some(item => item.id === props.selectedAnnotationId);
              return <Pressable key={mark.id} pointerEvents={props.onAnnotationSelectionChange ? 'auto' : 'none'} disabled={!props.onAnnotationSelectionChange}
                accessibilityLabel={next.accessibilityLabel} accessibilityRole="button" accessibilityState={{ selected: active }}
                {...captureProps('annotation')} onPress={() => props.onAnnotationSelectionChange?.(next)}
                style={[styles.mark, { left: clamp(mark.x - 24, 0, g.plotRight - 48), top: clamp(mark.y - 24, 0, g.volumeBottom - 48) }]}>
                <Text style={{ color: active ? colors.accent : colors.bone, backgroundColor: colors.lift, padding: 4 }}>
                  {props.annotationStyle === 'candle' ? '●' : mark.count > 1 ? mark.count : next.label}
                </Text>
              </Pressable>;
            })}
          {props.overlay && <View pointerEvents="box-none" {...captureProps('overlay')} style={StyleSheet.absoluteFill}>{props.overlay(g)}</View>}
        </>}
      </View>
      {props.tools.active.filter(r => !Number.isFinite(r.first)).map(r => <Text key={r.id} accessibilityLiveRegion="polite"
        style={{ color: colors.textDim, backgroundColor: colors.ground }}>{props.tools.choices.find(t => t.result === r)?.label} · Not enough data</Text>)}
      {drawings.hint && <Text accessibilityLiveRegion="polite" style={{ color: colors.accent, backgroundColor: colors.ground }}>{drawings.hint}</Text>}
      {(props.panel || props.tools.choices.length > 0 || drawings.choices.length > 0 || renderControls) && <View {...captureProps('toolbar')}>
        {(props.panel || props.tools.choices.length > 0 || drawings.choices.length > 0) && <PriceToolbar studies={props.tools} bare={!props.panel} drawings={drawings} capture={gestures.capture}
          chart={drawings.actions.length ? { ...props, editingActions: drawings.actions } : props} controls={controls} intervals={intervals} levels={levels} />}
        {renderControls?.(controls)}
      </View>}
    </>
  );
}

function Drawing({ tools, shapes, data, guides, layerState, layer, mode, series, plot, font, charWidth, tickCount, formatPrice, formatAxisPrice = formatPrice,
  formatTime, selected, stamp }: PriceChartProps & {
    tools: Studies;
    shapes?: ReactNode;
    layerState: MarketLayerState;
    guides: readonly MarketLevel[];
    selected: MarketSample | null;
    stamp: (time: number) => string;
    data: readonly MarketSample[];
    plot: NonNullable<ReturnType<typeof priceGeometry>>;
    font: number;
    charWidth: number;
    tickCount: number;
  }) {
  const { geometry: g, live } = plot;
  const hasTools = shapes !== undefined || tools.choices.length > 0;
  const clip = useId().replace(/[^a-zA-Z0-9]/g, '');
  const bars = series.kind === 'candles' ? data as readonly import('./market-chart.types').MarketCandle[] : null;
  const candles = bars && mode === 'candles' ? buildCandlestickPaths(bars, g) : null;
  const volumes = bars && tools.volume ? buildVolumePaths(bars, g, true, tools.volumes) : null;
  const value = selected ? sampleValue(selected) : live;
  const rawY = value === null ? null : plot.yForValue(value);
  const liveY = rawY === null ? null : clamp(rawY, font / 2 + 4, g.volumeBottom - font / 2 - 4);
  const edge = rawY !== null && rawY < 0 ? '↑ ' : rawY !== null && rawY > g.volumeBottom ? '↓ ' : '';
  const quote = value === null ? null : edge + formatPrice(value);
  const filled = !!selected || plot.atLiveEdge;
  const x = selected ? clamp(plot.xForTime(selected.timeMs), 0, g.plotRight) : 0;
  const badge = selected ? stamp(selected.timeMs) : '';
  const inset = tokens.spacing.sm;
  const badgeWidth = Math.min(g.width, badge.length * charWidth + 2 * inset);
  const badgeX = clamp(x - badgeWidth / 2, 0, g.width - badgeWidth);
  const axis = g.width - g.plotRight;
  const fit = (text: string) => Math.min(font, font * (axis - 10) / Math.max(1, text.length * charWidth));
  const positions = levelLayout(guides, plot.yForValue, g.volumeBottom, font + 10, liveY);
  const ticks = createPriceTicks(g, tickCount);
  const prices = new Set<string>();
  const times = new Set<string>();
  const timeLabels: ReactNode[] = [];
  let lastRight = 0;
  for (let i = g.visibleStartIndex; !selected && i <= g.visibleEndIndex; i++) {
    const time = formatTime(data[i].timeMs);
    const x = xForCandleIndex(g, i);
    const half = time.length * charWidth / 2;
    if (x - half < lastRight || x + half > g.plotRight || times.has(time)) continue;
    times.add(time);
    lastRight = x + half + 24;
    timeLabels.push(
      <Line key={`time-${i}`} x1={x} x2={x} y1={0} y2={g.volumeBottom} stroke={colors.textDim} opacity={0.085} />,
      <Label key={i} x={x} y={g.timeAxisY + font * 0.33} textAnchor="middle"
        fill={colors.textDim} fontSize={font} fontFamily="monospace">{time}</Label>
    );
  }
  return (
      <Svg width={g.width} height={g.height}>
        {ticks.map(({ value, y }) => {
          const text = formatAxisPrice(value);
          const show = !positions.some(p => p.badge !== null && Math.abs(p.badge - y) < font + 8) &&
            !prices.has(text) && text !== quote && (liveY === null || Math.abs(y - liveY) > font * 1.5 + 4);
          if (show) prices.add(text);
          return [
            <Line key={`grid-${y}`} x1={0} x2={g.plotRight} y1={y} y2={y} stroke={colors.textDim} opacity={0.085} />,
            show && <Label key={`axis-${y}`} x={g.plotRight + 6} y={y + font * 0.33}
              fontSize={fit(text)} fontFamily="monospace" fill={colors.textDim}>{text}</Label>,
          ];
        })}
        <Defs>
          {/* The primary clip starts at zero. Only inset layers use plotWidth. */}
          <ClipPath id={clip}><Rect width={g.plotRight} height={g.volumeBottom} /></ClipPath>
          {hasTools && <ClipPath id={clip + 'tools'}><Rect x={g.plotLeft} width={g.plotWidth} height={g.volumeBottom} /></ClipPath>}
          {tools.lower && <ClipPath id={clip + 'lower'}><Rect x={g.plotLeft} y={g.volumeBottom} width={g.plotWidth} height={plot.axisTop - g.volumeBottom} /></ClipPath>}
        </Defs>
        <G clipPath={`url(#${clip})`}>
          {(['positive', 'negative'] as const).map(side => {
            const color = side === 'positive' ? colors.viridian : colors.vermillion;
            return [
              volumes?.[side] && <Path key={`volume-${side}`} d={volumes[side]} fill={color} opacity={0.22} />,
              candles?.[side] && <Path key={side} d={candles[side]} fill={color} stroke={color} strokeWidth={1} />,
            ];
          })}
          {mode === 'line' && (data.length === 1
            ? <Circle cx={plot.xForTime(data[0].timeMs)} cy={plot.yForValue(sampleValue(data[0]))} r={4} fill={colors.viridian} />
            : <Path d={visibleLine(data, plot)} stroke={colors.viridian} fill="none" strokeWidth={2} />)}
          {positions.map(({ level, raw, arrow }) => !arrow &&
            <Line key={level.id} x1={0} x2={g.plotRight} y1={raw} y2={raw} stroke={levelColor(level)} strokeDasharray="3 4" />)}
          {tools.active.length > 0 && <StudyLayer results={tools.active} plot={plot} lower={false}
            clip={clip + 'tools'} inspection={selected} format={formatPrice} />}
          {shapes !== undefined && <G clipPath={'url(#' + clip + 'tools)'}>{shapes}</G>}
          {layer?.render?.(plot, layerState)}
        </G>
        {tools.lower && <StudyLayer results={tools.active} plot={plot} lower clip={clip + 'lower'} inspection={selected} format={formatPrice} />}
        {positions.map(({ level, badge, arrow }) => {
          if (badge === null) return null;
          const text = arrow + formatPrice(level.value);
          const color = levelColor(level);
          return <G key={level.id}>
            <Rect x={g.plotRight + 1} y={badge - font / 2 - 4} width={axis - 2} height={font + 8}
              rx={4} stroke={color} fill={colors.walletCore} />
            <Label x={g.plotRight + 5} y={badge + font * 0.33} fontSize={fit(text)} fontFamily="monospace" fill={color}>
              {text}
            </Label>
          </G>;
        })}
        <Line x1={g.plotRight} x2={g.plotRight} y1={0} y2={plot.axisTop} stroke={colors.borderMuted} />
        {selected ? <>
          <Line x1={x} x2={x} y1={0} y2={plot.axisTop} stroke={colors.accent} strokeDasharray="3 3" />
          <Rect x={0} y={plot.axisTop} width={g.width} height={g.height - plot.axisTop} fill={colors.walletCore} />
          <Rect x={badgeX} y={g.timeAxisY - (font + inset) / 2} width={badgeWidth} height={font + inset} rx={5} fill={colors.accent} />
          <Label x={badgeX + badgeWidth / 2} y={g.timeAxisY + font * 0.34} textAnchor="middle"
            fontSize={Math.min(font, font * (badgeWidth - inset * 2) / Math.max(1, badge.length * charWidth))}
            fontFamily="monospace" fill={colors.walletCore}>{badge}</Label>
        </> : timeLabels}
        {liveY !== null && quote !== null && [
          !edge && rawY !== null && <Line key="guide" x1={0} x2={g.plotRight} y1={rawY} y2={rawY}
            stroke={colors.accent} strokeDasharray="3 4" />,
          selected && !edge && rawY !== null && <Circle key="dot" cx={x} cy={rawY} r={4.5}
            fill={colors.accent} stroke={colors.walletCore} strokeWidth={2} />,
          <Rect key="marker" x={g.plotRight} y={liveY - font / 2 - 4} width={axis} height={font + 8}
            rx={4} fill={filled ? colors.accent : colors.walletCore} stroke={colors.accent} />,
          <Label key="quote" x={g.plotRight + 5} y={liveY + font * 0.33} fontSize={fit(quote)}
            fontFamily="monospace" fill={filled ? colors.walletCore : colors.accent}>{quote}</Label>,
        ]}
      </Svg>
  );
}

const styles = StyleSheet.create({
  hit: { position: 'absolute', left: 0, top: 0 },
  outline: { borderColor: colors.accent, borderWidth: 2 },
  adjusting: { backgroundColor: colors.lift, opacity: 0.25 },
  card: { borderWidth: 1, borderRadius: 12, borderColor: colors.borderMuted, overflow: 'hidden', backgroundColor: colors.walletCore },
  mark: { position: 'absolute', width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  message: { alignItems: 'center', justifyContent: 'center', padding: 12, gap: 4 },
  title: { color: colors.bone, fontSize: 16 },
  description: { color: colors.textDim },
});
