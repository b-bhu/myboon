import { useId, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { tokens } from '@/theme/tokens';
import type { MarketCandle, MarketChartMode } from './market-chart.types';
import { STORY_AXIS_HEIGHT, STORY_GRAPH_HEIGHT, STORY_RAIL_HEIGHT, storyGraph, storyHitBox } from './story-market-plot.geometry';

interface StoryMarketPlotProps {
  candles: readonly MarketCandle[];
  mode: MarketChartMode;
  width: number;
  step: number;
  groups: readonly { at: number; count: number; accessibilityLabel?: string }[];
  selectedGroup: number;
  selectedAt: number;
  onGroupPress: (index: number) => void;
  formatPrice: (value: number) => string;
  formatTime: (ms: number) => string;
  loading: boolean;
}

const { accent, bone, textDim, textFaint, viridian, vermillion, walletCore } = tokens.colors;

export function StoryMarketPlot({
  candles, mode, width, step, groups, selectedGroup, selectedAt,
  onGroupPress, formatPrice, formatTime, loading,
}: StoryMarketPlotProps) {
  const gradient = 'story' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const graph = useMemo(() => loading ? null : storyGraph(candles, mode, width, step),
    [candles, mode, width, step, loading]);
  const last = candles.length - 1;
  const latest = candles[last];
  const selected = candles[selectedAt];
  const ticks = [...new Set([0, Math.round(last / 2), last])];
  const summary = graph
    ? [mode === 'candles' ? 'Candlesticks' : 'Price line', formatTime(candles[0].timeMs),
      'to ' + formatTime(latest.timeMs), 'latest close ' + formatPrice(latest.close),
      selected && 'selected close ' + formatPrice(selected.close) + ' at ' + formatTime(selected.timeMs)]
      .filter(Boolean).join(', ')
    : loading ? 'Loading price history' : 'Price history unavailable';

  const point = selected && graph ? { x: graph.x(selectedAt), y: graph.y(selected.close) } : null;
  const price = selected && graph ? formatPrice(selected.close) : '';
  // Try both sides of the guide. Skip the label if it would cover the series.
  const label = point && graph && [18, width - 18 - price.length * 7].flatMap(left =>
    [point.y - 14, point.y + 14].map(y => ({ left, y }))
  ).find(({ left, y }) => {
    const right = left + price.length * 7;
    if (left < 16 || right > width - 16 || y < 9 || y > STORY_GRAPH_HEIGHT - 10) return false;
    return candles.every((c, i) => {
      if (graph.x(Math.min(i + 1, last)) < left - 8 || graph.x(Math.max(i - 1, 0)) > right + 8) return true;
      const next = candles[Math.min(i + 1, last)];
      const high = mode === 'candles' ? c.high : Math.max(c.close, next.close);
      const low = mode === 'candles' ? c.low : Math.min(c.close, next.close);
      return graph.y(high) > y + 10 || graph.y(low) < y - 10;
    });
  });

  return <View style={styles.canvas}>
    {width > 36 && <>
      <View accessible accessibilityRole="image" accessibilityLabel={summary} accessibilityState={{ busy: loading }}>
        <Svg width={width} height={STORY_GRAPH_HEIGHT} pointerEvents="none">
          {[18, 60, 102, 144].map(y => <Line key={y} x1={18} x2={width - 18} y1={y} y2={y}
            stroke={textFaint} strokeOpacity={0.18} />)}
          {graph && <>
            {graph.area && <>
              <Defs>
                <LinearGradient id={gradient} x1="0%" y1="0%" x2="0%" y2="100%">
                  <Stop offset="0" stopColor={bone} stopOpacity={0.16} />
                  <Stop offset="1" stopColor={viridian} stopOpacity={0} />
                </LinearGradient>
              </Defs>
              <Path d={graph.area} fill={'url(#' + gradient + ')'} />
            </>}
            {graph.volumes && <Path d={graph.volumes.positive + graph.volumes.negative} fill={textDim} opacity={0.24} />}
            {point && <Line x1={18} x2={width - 18} y1={point.y} y2={point.y}
              stroke={accent} strokeOpacity={0.68} strokeDasharray="2 4" />}
            {graph.bars ? <>
              <Path d={graph.bars.positive} fill={viridian} stroke={viridian} strokeWidth={graph.strokeWidth} />
              <Path d={graph.bars.negative} fill={vermillion} stroke={vermillion} strokeWidth={graph.strokeWidth} />
            </> : <Path d={graph.line} stroke={bone} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" fill="none" />}
            {label && <SvgText x={label.left} y={label.y + 4} fontSize={11} fontWeight="600" fill={accent}>{price}</SvgText>}
            {point && <Circle cx={point.x} cy={point.y} r={6.5} stroke={accent} strokeWidth={2} fill="none" />}
            <Circle cx={graph.x(last)} cy={graph.y(latest.close)} r={3.5} fill={accent} />
          </>}
        </Svg>
      </View>
      <View style={styles.rail}>
        {graph && groups.map(({ at, count, accessibilityLabel }, index) => {
          if (!candles[at]) return null;
          const active = selectedGroup === index;
          const box = storyHitBox(graph.x(at), width);
          return <Pressable key={at} accessibilityRole="button" accessibilityState={{ selected: active }}
            accessibilityLabel={accessibilityLabel ?? count + (count === 1 ? ' event, ' : ' events, ') + formatTime(candles[at].timeMs)}
            onPress={() => onGroupPress(index)}
            style={({ pressed }) => [styles.target, { left: box.left, width: box.width, opacity: pressed ? 0.6 : 1 }]}>
            <View style={[styles.marker, active && styles.active, { left: box.offset }]}>
              {count > 1 ? <Text style={[styles.count, active && styles.selectedCount]} maxFontSizeMultiplier={1.15}
                adjustsFontSizeToFit numberOfLines={1}>
                {count}
              </Text> : <View style={[styles.dot, active && styles.selectedDot]} />}
            </View>
          </Pressable>;
        })}
      </View>
      <Svg width={width} height={STORY_AXIS_HEIGHT} pointerEvents="none">
        {graph ? ticks.map(i => {
          const middle = i > 0 && i < last;
          const time = formatTime(candles[i].timeMs);
          // With four candles the middle tick is two thirds across the plot.
          // Let it extend to the left when the final timestamp needs the space.
          const remaining = width - 18 - graph.x(i);
          const compact = middle && remaining < 128;
          const anchor = last === 0 ? 'middle' : i === 0 ? 'start' : remaining < 100 ? 'end' : 'middle';
          return <SvgText key={i} x={graph.x(i)} y={13} fill={textDim}
            fontSize={11} textAnchor={anchor}>
            {compact ? time.replace(/^.* (\d\d:\d\d)$/, '$1') : time}
          </SvgText>;
        }) : loading && [18, width / 2 - 20, width - 58].map(x =>
          <Rect key={x} x={x} y={4} width={40} height={7} rx={3} fill={textFaint} opacity={0.2} />)}
      </Svg>
    </>}
  </View>;
}

const styles = StyleSheet.create({
  canvas: { height: STORY_GRAPH_HEIGHT + STORY_RAIL_HEIGHT + STORY_AXIS_HEIGHT },
  rail: { height: STORY_RAIL_HEIGHT },
  target: { position: 'absolute', height: STORY_RAIL_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  marker: { minWidth: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  active: { backgroundColor: accent },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: accent },
  selectedDot: { backgroundColor: walletCore },
  count: { color: accent, fontSize: 11, fontWeight: '700', paddingHorizontal: 4 },
  selectedCount: { color: walletCore },
});
