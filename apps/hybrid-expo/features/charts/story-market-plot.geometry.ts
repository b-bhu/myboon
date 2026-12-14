import { marketChartTheme } from './market-chart.theme';
import {
  buildCandlestickPaths, buildVolumePaths, createMarketChartGeometry,
  xForCandleIndex, yForPrice,
} from './market-chart.geometry';
import type { MarketCandle, MarketChartMode } from './market-chart.types';

export const STORY_GRAPH_HEIGHT = 164;
export const STORY_RAIL_HEIGHT = marketChartTheme.metrics.minimumHitTarget;
export const STORY_AXIS_HEIGHT = marketChartTheme.metrics.timeAxisHeight;

export function storyGraph(candles: readonly MarketCandle[], mode: MarketChartMode, width: number, step: number) {
  const n = candles.length;
  if (!n || width <= 36) return null;
  const spacing = (width - 36) / Math.max(1, n - 1);
  const volume = spacing >= 1 && candles.some(c => (c.volume ?? 0) > 0);
  // The line's visible range consists of closes only. Preserve full wick extremes in candle mode.
  const domain = mode === 'line' ? candles.map(c => ({ ...c, low: c.close, high: c.close })) : candles;
  const base = createMarketChartGeometry(domain, { start: 0, end: n }, width, STORY_GRAPH_HEIGHT + STORY_AXIS_HEIGHT, false);
  // The shared renderer centers each candle in a slot. Align the outer centers
  // with the parent's grouping coordinates, 18px from either edge.
  const left = n === 1 ? width / 2 : 18;
  const priceBottom = STORY_GRAPH_HEIGHT - (volume ? 24 : 4);
  const geometry = {
    ...base, plotLeft: left - spacing / 2, plotRight: width - left + spacing / 2,
    plotWidth: n * spacing, candleWidth: Math.min(10, spacing * 0.64),
    priceBottom, priceHeight: priceBottom - base.plotTop, volumeTop: STORY_GRAPH_HEIGHT - 16,
  };
  const x = (index: number) => xForCandleIndex(geometry, index);
  const y = (price: number) => yForPrice(geometry, price);
  let line = '';
  let area = '';
  let start = 0;
  let segment = '';
  if (mode === 'line') {
    candles.forEach((c, i) => {
      segment += (i === start ? 'M' : 'L') + x(i).toFixed(2) + ',' + y(c.close).toFixed(2);
      if (i + 1 < n && candles[i + 1].timeMs - c.timeMs <= step) return;
      // A singleton still needs a round dot. Never join or shade across a missing interval.
      line += segment + (i === start ? 'h0.1' : '');
      if (i > start) area += segment + 'V' + priceBottom + 'H' + x(start).toFixed(2) + 'Z';
      start = i + 1;
      segment = '';
    });
  }
  return {
    x, y, line, area,
    bars: mode === 'candles' ? buildCandlestickPaths(candles, geometry) : null,
    volumes: volume ? buildVolumePaths(candles, geometry) : null,
    strokeWidth: Math.min(1, spacing * 0.3),
  };
}

export function storyHitBox(x: number, width: number) {
  // Clip the target at the canvas edge instead of shifting into its neighbour.
  const half = STORY_RAIL_HEIGHT / 2;
  const left = Math.max(0, x - half);
  const right = Math.min(width, x + half);
  return { left, width: right - left, offset: x - (left + right) / 2 };
}
