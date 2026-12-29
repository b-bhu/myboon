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

export interface LegacyMarketChartProps {
  readonly preset?: undefined;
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

export interface MarketPoint {
  readonly timeMs: number;
  readonly value: number;
}
export type MarketSample = MarketPoint | MarketCandle;
export type MarketSeries =
  | { readonly kind: 'points'; readonly data: readonly MarketPoint[] }
  | { readonly kind: 'candles'; readonly data: readonly MarketCandle[] };

export interface MarketInterval {
  readonly id: string;
  readonly label: string;
  readonly durationMs: number;
}
export interface IntervalIntent {
  readonly marketKey: string;
  readonly seriesKey: string;
  readonly targetId: string;
  readonly requestId: string;
  readonly focalTimeMs: number;
  readonly relativeX: number;
  readonly visibleDurationMs: number;
  readonly atLiveEdge: boolean;
  readonly reason: 'select' | 'pinch' | 'reset';
}
export interface MarketLevel {
  readonly id: string;
  readonly value: number;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly tone?: 'accent' | 'positive' | 'negative' | 'neutral';
}
export type LevelVisibility = Readonly<Record<string, boolean>>;
export type MarketDrawingKind = 'trendline' | 'horizontal' | 'vertical' | 'ray' | 'rectangle' | 'fibonacci' | 'measure';
export type MarketStudyId = 'volume' | 'sma' | 'ema' | 'bollinger' | 'vwap' | 'supertrend' | 'rsi' | 'macd' | 'stochRsi' | 'atr';
export type MarketStudyParameters = Readonly<Partial<Record<
  'period' | 'multiplier' | 'fast' | 'slow' | 'signal' | 'window' | 'k' | 'd', number>>>;

export interface MarketDrawing {
  readonly id: string;
  readonly kind: string;
  readonly anchors: readonly MarketPoint[];
}
export interface MarketStudy {
  readonly id: string;
  readonly parameters: Readonly<Record<string, number | boolean | string>>;
}
export interface MarketChartAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: React.ReactNode;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly onPress?: () => void;
}
export type ChartProjection = import('./price-chart.geometry').PriceProjection;
export interface MarketLayerState {
  readonly drawings?: readonly MarketDrawing[];
  readonly onDrawingsChange?: (next: readonly MarketDrawing[]) => void;
  readonly studies?: readonly MarketStudy[];
  readonly onStudiesChange?: (next: readonly MarketStudy[]) => void;
}
export interface MarketLayer {
  /** Local plot coordinates. Keep transient drafts in the injected layer. */
  readonly render?: (plot: ChartProjection, state: MarketLayerState) => React.ReactNode;
  readonly hitHandle?: (plot: ChartProjection, x: number, y: number) => string | null;
  readonly hitTest?: (plot: ChartProjection, x: number, y: number) => string | null;
  readonly edit?: (id: string, point: MarketPoint, phase: 'start' | 'move' | 'end', state: MarketLayerState) => void;
  readonly cancel?: (id: string) => void;
}
interface PriceOptions extends MarketLayerState, Omit<LegacyMarketChartProps, 'preset' | 'candles' | 'mode' | 'initialRange'> {
  readonly marketKey: string;
  readonly allowedDrawingKinds?: readonly MarketDrawingKind[];
  readonly allowedStudyIds?: readonly MarketStudyId[];
  readonly studyParameters?: Partial<Record<MarketStudyId, MarketStudyParameters>>;
  readonly formatMeasureDelta?: (delta: number) => string;
  readonly initialRange?: import('./price-chart.geometry').PriceRange;
  /** Grow to the host's available height after measuring controls and retained copy. */
  readonly fitContainer?: boolean;
  readonly liveQuote?: number | null;
  readonly formatInspectionTime?: (timeMs: number) => string;
  readonly onPointSelectionChange?: (selection: (MarketPoint & { readonly index: number }) | null) => void;
  readonly maximumVisibleCandles?: number;
  readonly intervals?: readonly MarketInterval[];
  readonly activeIntervalId?: string;
  readonly startingIntervalId?: string;
  /** Only these targets have real data. Omit to keep density-only pinch. */
  readonly autoIntervalIds?: readonly string[];
  readonly ceilingIntervalId?: string;
  readonly onIntervalRequest?: (intent: IntervalIntent) => void;
  /** Pass null after cancellation or failure to allow another intent. */
  readonly pendingInterval?: IntervalIntent | null;
  readonly onResetRequests?: () => void;
  /** A supplied ID cancels only that generation. */
  readonly onCancelInterval?: (requestId?: string) => void;
  /** Include in the same immutable snapshot as a matching target series. */
  readonly transition?: IntervalIntent;
  /** Jump to the oldest loaded window and let the normal paging threshold request more. */
  readonly historySignal?: number;
  readonly historyCursor?: string | number;
  readonly levels?: readonly MarketLevel[];
  readonly levelsTitle?: string;
  readonly levelVisibility?: LevelVisibility;
  readonly onLevelVisibilityChange?: (next: LevelVisibility) => void;
  readonly layer?: MarketLayer;
  readonly actions?: readonly MarketChartAction[];
  readonly editingActions?: readonly MarketChartAction[];
  readonly onModeChange?: (mode: MarketChartMode) => void;
  readonly showZoom?: boolean;
  readonly showReset?: boolean;
}
export type PriceChartProps = PriceOptions & (
  | { readonly series: Extract<MarketSeries, { kind: 'candles' }>; readonly mode: MarketChartMode }
  | { readonly series: Extract<MarketSeries, { kind: 'points' }>; readonly mode: 'line' }
);
export type MarketChartV2Props = { readonly preset: 'v2' } & (
  | PriceChartProps
  | (PriceOptions & { readonly candles: readonly MarketCandle[]; readonly mode: MarketChartMode })
);
export type MarketChartProps = LegacyMarketChartProps | MarketChartV2Props;
