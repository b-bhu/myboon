import { useId, useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { ClipPath, Defs, G, Line, Path, Rect, Text as Label } from 'react-native-svg';

import { buildCandlestickPaths, buildVolumePaths, createPriceTicks, xForCandleIndex } from './market-chart.geometry';
import { normalizeMarketCandles } from './market-chart.normalization';
import { tokens } from '@/theme/tokens';
import type { MarketCandle, MarketChartStatus } from './market-chart.types';
import { openingWindow, priceGeometry, resolveWindow, zoomCount, type PriceRange, type PriceWindow } from './price-chart.geometry';

const { colors } = tokens;

export interface PriceChartProps {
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

function Snapshot(props: PlotProps & { data: readonly MarketCandle[] }) {
  const { data, initialRange, initialVisibleCandles, renderControls, height = 360 } = props;
  const [window, setWindow] = useState<PriceWindow>(() => {
    const { start, end } = openingWindow(data, initialRange, initialVisibleCandles);
    return { count: end - start, endTimeMs: end === data.length ? null : data[end - 1].timeMs };
  });
  const viewport = resolveWindow(data, window);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { fontScale } = useWindowDimensions();
  const font = 11 * fontScale;
  const [unit, setUnit] = useState(0);
  const charWidth = unit || font * 0.62;
  const format = props.formatAxisPrice ?? props.formatPrice;
  // Measure a monospace run once per font scale. The first projection estimates
  // the price domain before allocating the final label column.
  const project = (axis: number) => priceGeometry(data, viewport, size.width, size.height, axis, font, props.liveQuote, window.centerTimeMs);
  const estimate = project(48);
  const tickCount = Math.max(2, Math.min(9, Math.floor(size.height / (font * 3.5))));
  const labels = estimate ? createPriceTicks(estimate.geometry, tickCount).map(t => format(t.value)) : [];
  if (estimate && estimate.live !== null) labels.push(props.formatPrice(estimate.live));
  const axis = Math.min(size.width * 0.56, Math.max(48, Math.ceil(Math.max(0, ...labels.map(s => s.length)) * charWidth) + 14));
  const plot = height > 0 ? project(axis) : null;
  const center = plot && plot.timeForX((plot.geometry.plotLeft + plot.geometry.plotRight) / 2);
  // A supplied historical range has no pixel midpoint until the first valid layout.
  if (window.endTimeMs !== null && window.centerTimeMs === undefined && center !== null) {
    setWindow({ ...window, centerTimeMs: center });
  }

  function zoom(direction: 'in' | 'out') {
    if (zoomCount(data.length, Math.min(data.length, window.count), direction) === undefined) return undefined;
    return () => setWindow(previous => {
      const count = zoomCount(data.length, Math.min(data.length, previous.count), direction);
      if (count === undefined) return previous;
      if (previous.endTimeMs === null) return { count, endTimeMs: null };
      return { ...previous, count, centerTimeMs: center ?? previous.centerTimeMs };
    });
  }

  return (
    <>
      <View style={{ height }} onLayout={event => {
        const { width, height } = event.nativeEvent.layout;
        setSize({ width, height });
      }}>
        <Text accessible={false} allowFontScaling={false}
          style={{ position: 'absolute', opacity: 0, fontFamily: 'monospace', fontSize: font }}
          onLayout={e => setUnit(e.nativeEvent.layout.width / 6)}>012345</Text>
        {plot && <Drawing {...props} plot={plot} font={font} charWidth={charWidth} tickCount={tickCount} />}
      </View>
      {renderControls?.({
        zoomOut: zoom('out'), zoomIn: zoom('in'),
        reset: () => setWindow({ count: 34, endTimeMs: null }),
      })}
    </>
  );
}

function Drawing({ data, plot, font, charWidth, tickCount, formatPrice, formatAxisPrice = formatPrice,
  formatTime, accessibilityLabel }: PriceChartProps & {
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
  const liveY = live === null ? null : plot.yForValue(live);
  const quote = live === null ? null : formatPrice(live);
  const axis = g.width - g.plotRight;
  const fit = (text: string) => Math.min(font, font * (axis - 10) / Math.max(1, text.length * charWidth));
  const ticks = createPriceTicks(g, tickCount);
  const prices = new Set<string>();
  const times = new Set<string>();
  const timeLabels: ReactNode[] = [];
  let lastRight = 0;
  for (let i = g.visibleStartIndex; i <= g.visibleEndIndex; i++) {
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
  const last = data[g.visibleEndIndex];
  const direction = last.close === last.open ? 'flat' : last.close > last.open ? 'up' : 'down';
  const summary = [
    accessibilityLabel, formatTime(data[g.visibleStartIndex].timeMs), formatTime(last.timeMs),
    `Close ${formatPrice(last.close)} ${direction}`, quote === null ? null : `Live ${quote}`,
  ].filter(Boolean).join(', ');

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={summary}>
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
        {timeLabels}
        {liveY !== null && quote !== null && [
          <Line key="guide" x1={0} x2={g.plotRight} y1={liveY} y2={liveY}
            stroke={colors.accent} strokeDasharray="3 4" />,
          <Rect key="marker" x={g.plotRight} y={liveY - font / 2 - 4} width={axis} height={font + 8}
            rx={4} fill={colors.accent} />,
          <Label key="quote" x={g.plotRight + 5} y={liveY + font * 0.33} fontSize={fit(quote)}
            fontFamily="monospace" fill={colors.walletCore}>{quote}</Label>,
        ]}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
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
