export type MarketChartMode = 'candles' | 'line';

export interface MarketCandle {
  readonly timeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number | null;
}

export interface MarketChartAnnotation {
  readonly id: string;
  /** Exact candle timestamp used as the chart anchor. */
  readonly timeMs: number;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly imageUrl?: string | null;
  readonly fallbackText?: string;
  readonly count?: number;
  readonly tone?: 'accent' | 'positive' | 'negative' | 'neutral';
}

export type MarketChartStatus =
  | { readonly kind: 'ready' }
  | { readonly kind: 'loading'; readonly accessibilityLabel?: string }
  | { readonly kind: 'empty'; readonly title: string; readonly description?: string }
  | {
      readonly kind: 'error';
      readonly title: string;
      readonly description?: string;
      readonly retryLabel?: string;
    };

export interface MarketChartLayers {
  readonly volume?: boolean;
  readonly currentPrice?: boolean;
  readonly annotations?: boolean;
}

export interface MarketChartSelection {
  readonly candle: MarketCandle | null;
  readonly candleIndex: number | null;
}

export interface MarketChartViewport {
  readonly startTimeMs: number | null;
  readonly endTimeMs: number | null;
  readonly visibleStartIndex: number;
  readonly visibleEndIndex: number;
  readonly atLiveEdge: boolean;
}

export interface MarketChartProps {
  readonly overlay?: (geometry: import('./market-chart.geometry').MarketChartGeometry) => React.ReactNode;
  readonly includePrices?: readonly number[];
  readonly initialRange?: MarketChartViewport;

  /** Changes only when the market or interval changes, not for ordinary refreshes. */
  readonly seriesKey: string;
  readonly candles: readonly MarketCandle[];
  readonly mode: MarketChartMode;
  readonly status?: MarketChartStatus;
  readonly layers?: MarketChartLayers;
  readonly height?: number;
  readonly minimumVisibleCandles?: number;
  readonly initialVisibleCandles?: number;
  /** Empty candle slots kept after the latest candle so live data is not pinned to the edge. */
  readonly rightPaddingCandles?: number;
  /** Minimum fixed space after the latest candle, stable across zoom levels. */
  readonly rightPaddingPixels?: number;
  readonly formatPrice: (value: number) => string;
  readonly formatAxisPrice?: (value: number) => string;
  readonly formatTime: (timeMs: number) => string;
  readonly formatVolume?: (value: number) => string;
  readonly accessibilityLabel: string;
  /** Clear a long-press inspection when the gesture ends instead of pinning it. */
  readonly clearInspectionOnRelease?: boolean;
  readonly onSelectionChange?: (selection: MarketChartSelection) => void;
  readonly onViewportChange?: (viewport: MarketChartViewport) => void;
  readonly onLoadMoreHistory?: () => void;
  readonly hasMoreHistory?: boolean;
  readonly isLoadingHistory?: boolean;
  readonly historyLoadThreshold?: number;
  readonly onRetry?: () => void;
  readonly resetSignal?: number;
  /** Pin a dot and selection guide to each annotated candle instead of clustering nearby markers. */
  readonly annotationStyle?: 'cluster' | 'candle';
  readonly annotations?: readonly MarketChartAnnotation[];
  readonly selectedAnnotationId?: string | null;
  readonly onAnnotationSelectionChange?: (annotation: MarketChartAnnotation | null) => void;
}

export interface IndexViewport {
  /** Inclusive fractional candle-slot index. */
  readonly start: number;
  /** Exclusive fractional candle-slot index. */
  readonly end: number;
}
