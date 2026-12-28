import { useLayoutEffect, useRef, useId, useMemo, useState, type ReactNode } from 'react';
import { GestureDetector } from 'react-native-gesture-handler';
import { usePriceInput } from './price-chart.input';
import { buildMarketChartAccessibilityValue } from './market-chart.accessibility';
import { clamp, findCandleIndexByTime } from './market-chart.viewport';
import { type AccessibilityActionEvent, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Line, Path, Rect, Text as Label } from 'react-native-svg';

import { buildCandlestickPaths, buildVolumePaths, createPriceTicks, xForCandleIndex } from './market-chart.geometry';
import { normalizeMarketCandles } from './market-chart.normalization';
import { tokens } from '@/theme/tokens';
import type { MarketCandle, MarketChartSelection, MarketChartViewport, MarketChartStatus } from './market-chart.types';
import { density, inspectionTime, openingWindow, priceGeometry, resolveWindow, zoomCount, type PriceRange, type PriceWindow } from './price-chart.geometry';

const { colors } = tokens;

export interface PriceChartProps {
  readonly onSelectionChange?: (selection: MarketChartSelection) => void;
  readonly onViewportChange?: (viewport: MarketChartViewport) => void;
  readonly formatVolume?: (value: number) => string;
  readonly formatInspectionTime?: (timeMs: number) => string;
  readonly marketKey: string;
  readonly seriesKey: string;
  readonly series: { readonly kind: 'candles'; readonly data: readonly MarketCandle[] };
  readonly mode: 'candles';
  readonly liveQuote?: number | null;
  readonly formatPrice: (value: number) => string;
  readonly formatAxisPrice?: (value: number) => string;
  readonly formatTime: (timeMs: number) => string;
  readonly accessibilityLabel: string;
  readonly height?: number;
  readonly initialRange?: PriceRange;
  readonly initialVisibleCandles?: number;
  readonly status?: MarketChartStatus;
  readonly onRetry?: () => void;
}

export interface PriceControls {
  readonly zoomIn?: () => void;
  readonly zoomOut?: () => void;
  readonly reset: () => void;
}

type PlotProps = PriceChartProps & { readonly renderControls?: (controls: PriceControls) => ReactNode };

export function PriceChartPanel(props: PriceChartProps) {
  return (
    <View style={styles.card}>
      <PriceChartPlot {...props} renderControls={controls => (
        <View style={styles.toolbar}>
          <Action label="Zoom out" text="−" press={controls.zoomOut} />
          <Action label="Zoom in" text="+" press={controls.zoomIn} />
          <Action label="Reset chart" text="Reset" press={controls.reset} />
        </View>
      )} />
    </View>
  );
}

function Action({ label, text, press }: { label: string; text: string; press?: () => void }) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: !press }} disabled={!press} onPress={press}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      style={({ pressed }) => [styles.button, focused && styles.focus, pressed && styles.pressed]}>
      <Text style={{ color: press ? colors.bone : colors.textDim, fontSize: text.length === 1 ? 22 : 14 }}>
        {text}
      </Text>
    </Pressable>
  );
}

export function PriceChartPlot(props: PlotProps) {
  const { series, status, onRetry, marketKey, seriesKey } = props;
  const { candles } = useMemo(() => normalizeMarketCandles(series.data), [series.data]);
  const available = candles.length > 0 && status?.kind !== 'empty';
  const message = status?.kind === 'loading' ? status.accessibilityLabel ?? 'Loading chart'
    : status?.kind === 'error' || status?.kind === 'empty' ? status.title
    : available ? null : 'No chart data';

  return (
    <>
      {available && <Snapshot key={JSON.stringify([marketKey, seriesKey])} {...props} data={candles} />}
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

function direction(row: MarketCandle) {
  return row.close === row.open ? 'flat' : row.close > row.open ? 'up' : 'down';
}

function Snapshot(props: PlotProps & { data: readonly MarketCandle[] }) {
  const { data, initialRange, initialVisibleCandles, renderControls, height = 360 } = props;
  const [window, setWindow] = useState<PriceWindow>(() => {
    const { start, end } = openingWindow(data, initialRange, initialVisibleCandles);
    return { count: end - start, endTimeMs: end === data.length ? null : data[end - 1].timeMs };
  });

  const [scale, setScale] = useState(1);
  const [selectedTime, selectTime] = useState<number | null>(null);
  const selectedIndex = findCandleIndexByTime(data, selectedTime);
  const [opening] = useState(() => ({
    count: window.count,
    latest: data[data.length - 1].timeMs,
    liveCount: initialVisibleCandles,
  }));
  const [focus, setFocus] = useState('');
  const [pressed, setPressed] = useState('');
  const previous = useRef<MarketChartSelection>({ candle: null, candleIndex: null });
  const callback = useRef(props.onSelectionChange);

  function inspect(index: number | null) {
    const candle = index === null ? null : data[index];
    const last = previous.current;
    if (last.candleIndex === index && last.candle?.timeMs === candle?.timeMs &&
      last.candle?.open === candle?.open && last.candle?.close === candle?.close &&
      last.candle?.high === candle?.high && last.candle?.low === candle?.low &&
      last.candle?.volume === candle?.volume) return;
    previous.current = { candle, candleIndex: index };
    selectTime(candle?.timeMs ?? null);
    callback.current?.(previous.current);
  }

  useLayoutEffect(() => {
    callback.current = props.onSelectionChange;
    if (selectedTime !== null) inspect(selectedIndex);
  }, [data, selectedTime, selectedIndex, props.onSelectionChange]);
  const [axisLock, lockAxis] = useState<number | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { fontScale } = useWindowDimensions();
  const font = 11 * fontScale;
  const [unit, setUnit] = useState(0);
  const charWidth = unit || font * 0.62;
  const format = props.formatAxisPrice ?? props.formatPrice;
  // Measure a monospace run once per font scale. The first projection estimates
  // the price domain before allocating the final label column.
  const tickCount = Math.max(2, Math.min(9, Math.floor(size.height / (font * 3.5))));
  const plot = useMemo(() => {
    if (!(height > 0 && size.width > 0 && size.height > 0)) return null;
    const viewport = resolveWindow(data, window);
    const project = (axis: number) => priceGeometry(data, viewport, size.width, size.height, axis,
      font, props.liveQuote, window.centerTimeMs, scale, window.focalX);
    if (axisLock !== null) return project(axisLock);
    const estimate = project(48);
    if (!estimate) return null;
    const labels = createPriceTicks(estimate.geometry, tickCount).map(t => format(t.value));
    if (estimate.live !== null) labels.push(props.formatPrice(estimate.live));
    const measured = Math.ceil(Math.max(...labels.map(s => s.length)) * charWidth) + 14;
    const axis = Math.max(48, Math.min(size.width * 0.56, measured));
    return axis === 48 ? estimate : project(axis);
  }, [data, height, size, window, scale, font, props.liveQuote, props.formatPrice, format, axisLock, tickCount, charWidth]);
  const center = plot && plot.timeForX((plot.geometry.plotLeft + plot.geometry.plotRight) / 2);
  // A supplied historical range has no pixel midpoint until the first valid layout.
  useLayoutEffect(() => {
    if (window.endTimeMs !== null && window.centerTimeMs === undefined && center !== null) {
      setWindow({ ...window, centerTimeMs: center });
    }
  }, [window, center]);


  function anchored(count: number): PriceWindow {
    return window.endTimeMs === null || center === null ? { count, endTimeMs: null }
      : { count, endTimeMs: center, centerTimeMs: center };
  }

  function reset(region: 'plot' | 'price' | 'time') {
    if (region !== 'time') setScale(1);
    if (region === 'time') setWindow(anchored(Math.min(data.length, opening.count)));
    if (region === 'plot') {
      // A historical range seeds this snapshot. After the live edge advances,
      // return to the live opening count rather than replaying that old range.
      const count = data[data.length - 1].timeMs > opening.latest
        ? data.length - openingWindow(data, undefined, opening.liveCount).start
        : Math.min(data.length, opening.count);
      setWindow({ count, endTimeMs: null });
    }
  }

  const pending = useRef<{ frame: number; event: MarketChartViewport } | null>(null);
  function discardNotification() {
    if (pending.current) cancelAnimationFrame(pending.current.frame);
    pending.current = null;
  }
  const { gestures, host } = usePriceInput({
    interrupt: discardNotification, lockAxis, plot, window, length: data.length,
    scale, move: setWindow, magnify: setScale, inspect, reset,
  });

  const g = plot?.geometry;
  const viewportListener = useRef(props.onViewportChange);
  const sent = useRef('');
  useLayoutEffect(() => {
    viewportListener.current = props.onViewportChange;
    if (!g || !gestures.isActive() || !props.onViewportChange) {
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
    if (!g) return;
    gestures.cancel(region !== 'plot' || name === 'clear' || name === 'reset');
    if (name === 'reset' || (region !== 'plot' && name === 'activate')) return reset(region);
    if (region === 'plot') {
      if (name === 'clear') return;
      const step = name === 'previous' ? -1 : name === 'next' ? 1 : 0;
      inspect(clamp((selectedIndex ?? g.visibleEndIndex) + step, g.visibleStartIndex, g.visibleEndIndex));
    } else if (region === 'price') {
      setScale(clamp(scale * (name === 'increment' ? 1.25 : 0.8), 0.25, 8));
    } else {
      setWindow(anchored(density(data.length, window.count * (name === 'increment' ? 0.8 : 1.25))));
    }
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
  const description = buildMarketChartAccessibilityValue(selected, props.formatPrice, stamp, props.formatVolume);
  const summary = g && [
    props.accessibilityLabel,
    description ?? [props.formatTime(data[g.visibleStartIndex].timeMs), props.formatTime(data[g.visibleEndIndex].timeMs),
      'Close ' + props.formatPrice(data[g.visibleEndIndex].close)].join(', '),
  ].join(', ') + ' ' + direction(selected ?? data[g.visibleEndIndex]) +
    (!selected && plot && plot.live !== null ? ', Live ' + props.formatPrice(plot.live) : '');
  function zoom(direction: 'in' | 'out') {
    if (zoomCount(data.length, Math.min(data.length, window.count), direction) === undefined) return undefined;
    return () => {
      gestures.cancel();
      setWindow(previous => {
        const count = zoomCount(data.length, Math.min(data.length, previous.count), direction);
        if (count === undefined) return previous;
        if (previous.endTimeMs === null) return { count, endTimeMs: null };
        return { ...previous, count, focalX: undefined, centerTimeMs: center ?? previous.centerTimeMs };
      });
    };
  }

  return (
    <>
      <View style={{ height }} onLayout={event => {
        const { width, height } = event.nativeEvent.layout;
        if (window.focalX !== undefined && center !== null) setWindow(anchored(window.count));
        setSize({ width, height });
      }}>
        <Text accessible={false} allowFontScaling={false}
          style={{ position: 'absolute', opacity: 0, fontFamily: 'monospace', fontSize: font }}
          onLayout={e => setUnit(e.nativeEvent.layout.width / 6)}>012345</Text>

        {plot && g && <>
          <Drawing {...props} plot={plot} selected={selected} stamp={stamp} font={font} charWidth={charWidth} tickCount={tickCount} />
          <GestureDetector gesture={gestures.plot}>
            <View ref={host} {...regionProps('plot')} accessibilityRole="image" accessibilityLabel={summary}
              accessibilityActions={[{ name: 'activate', label: 'Inspect candle' }, { name: 'previous', label: 'Previous candle' },
                { name: 'next', label: 'Next candle' }, { name: 'clear', label: 'Clear inspection' }, { name: 'reset', label: 'Reset chart' }]}
              style={[styles.hit, { width: g.plotRight, height: g.volumeBottom }, ...feedback('plot')]} />
          </GestureDetector>
          <GestureDetector gesture={gestures.price}>
            <View {...regionProps('price')} accessibilityRole="adjustable" accessibilityLabel="Price scale"
              accessibilityValue={{ text: Math.round(scale * 100) + '%' }}
              accessibilityActions={adjustments}
              style={[styles.hit, { left: g.plotRight, right: 0, height: g.volumeBottom }, ...feedback('price')]} />
          </GestureDetector>
          <GestureDetector gesture={gestures.time}>
            <View {...regionProps('time')} accessibilityRole="adjustable" accessibilityLabel="Time scale"
              accessibilityValue={{ text: window.count.toFixed(1) + ' candles' }}
              accessibilityActions={adjustments}
              style={[styles.hit, { top: g.volumeBottom, right: 0, bottom: 0 }, ...feedback('time')]} />
          </GestureDetector>
        </>}
      </View>
      {renderControls && <View onTouchStart={() => gestures.cancel()}>{renderControls({
        zoomOut: zoom('out'), zoomIn: zoom('in'),
        reset: () => { gestures.cancel(); reset('plot'); },
      })}</View>}
    </>
  );
}

function Drawing({ data, plot, font, charWidth, tickCount, formatPrice, formatAxisPrice = formatPrice,
  formatTime, selected, stamp }: PriceChartProps & {
    selected: MarketCandle | null;
    stamp: (time: number) => string;
    data: readonly MarketCandle[];
    plot: NonNullable<ReturnType<typeof priceGeometry>>;
    font: number;
    charWidth: number;
    tickCount: number;
  }) {
  const { geometry: g, live } = plot;
  const clip = useId().replace(/[^a-zA-Z0-9]/g, '');
  const candles = buildCandlestickPaths(data, g);
  const volumes = buildVolumePaths(data, g, true);
  const value = selected?.close ?? live;
  const rawY = value === null ? null : plot.yForValue(value);
  const liveY = rawY === null ? null : clamp(rawY, font / 2 + 4, g.volumeBottom - font / 2 - 4);
  const edge = rawY !== null && rawY < 0 ? '↑ ' : rawY !== null && rawY > g.volumeBottom ? '↓ ' : '';
  const quote = value === null ? null : edge + formatPrice(value);
  const x = selected ? clamp(plot.xForTime(selected.timeMs), 0, g.plotRight) : 0;
  const badge = selected ? stamp(selected.timeMs) : '';
  const inset = tokens.spacing.sm;
  const badgeWidth = Math.min(g.width, badge.length * charWidth + 2 * inset);
  const badgeX = clamp(x - badgeWidth / 2, 0, g.width - badgeWidth);
  const axis = g.width - g.plotRight;
  const fit = (text: string) => Math.min(font, font * (axis - 10) / Math.max(1, text.length * charWidth));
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
          const show = !prices.has(text) && text !== quote && (liveY === null || Math.abs(y - liveY) > font * 1.5 + 4);
          if (show) prices.add(text);
          return [
            <Line key={`grid-${y}`} x1={0} x2={g.plotRight} y1={y} y2={y} stroke={colors.textDim} opacity={0.085} />,
            show && <Label key={`axis-${y}`} x={g.plotRight + 6} y={y + font * 0.33}
              fontSize={fit(text)} fontFamily="monospace" fill={colors.textDim}>{text}</Label>,
          ];
        })}
        <Defs>
          <ClipPath id={clip}><Rect width={g.plotRight} height={g.volumeBottom} /></ClipPath>
        </Defs>
        <G clipPath={`url(#${clip})`}>
          {(['positive', 'negative'] as const).map(side => {
            const color = side === 'positive' ? colors.viridian : colors.vermillion;
            return [
              volumes[side] && <Path key={`volume-${side}`} d={volumes[side]} fill={color} opacity={0.22} />,
              candles[side] && <Path key={side} d={candles[side]} fill={color} stroke={color} strokeWidth={1} />,
            ];
          })}
        </G>
        <Line x1={g.plotRight} x2={g.plotRight} y1={0} y2={g.volumeBottom} stroke={colors.borderMuted} />
        {selected ? <>
          <Line x1={x} x2={x} y1={0} y2={g.volumeBottom} stroke={colors.accent} strokeDasharray="3 3" />
          <Rect x={0} y={g.volumeBottom} width={g.width} height={g.height - g.volumeBottom} fill={colors.walletCore} />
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
            rx={4} fill={colors.accent} />,
          <Label key="quote" x={g.plotRight + 5} y={liveY + font * 0.33} fontSize={fit(quote)}
            fontFamily="monospace" fill={colors.walletCore}>{quote}</Label>,
        ]}
      </Svg>
  );
}

const styles = StyleSheet.create({
  hit: { position: 'absolute', left: 0, top: 0 },
  outline: { borderColor: colors.accent, borderWidth: 2 },
  adjusting: { backgroundColor: colors.lift, opacity: 0.25 },
  card: { borderWidth: 1, borderRadius: 12, borderColor: colors.borderMuted, overflow: 'hidden', backgroundColor: colors.walletCore },
  toolbar: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 6, backgroundColor: colors.ground,
    borderTopWidth: 1, borderColor: colors.borderMuted },
  button: { minWidth: 48, minHeight: 48, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center',
    borderRadius: 8, borderColor: colors.ground, borderWidth: 2 },
  focus: { borderColor: colors.accent },
  pressed: { backgroundColor: colors.lift },
  message: { alignItems: 'center', justifyContent: 'center', padding: 12, gap: 4 },
  title: { color: colors.bone, fontSize: 16 },
  description: { color: colors.textDim },
});
