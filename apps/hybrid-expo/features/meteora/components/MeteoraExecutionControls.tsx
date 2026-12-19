import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { MeteoraStrategy } from '@myboon/shared/meteora';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { TokenIcon } from '@/components/TokenIcon';
import {
  liquidityDistributionWeight,
} from '@/features/meteora/meteora.form';
import {
  type MeteoraPositionTokenMode,
} from '@/features/meteora/meteora.position-range';
import {
  type MeteoraOwnLiquidityBin,
} from '@/features/meteora/meteora.liquidity-distribution';
import { rangeHandleGeometry } from '@/features/meteora/meteora.position-form';
import { projectRangeDrag, rangeHitAreas, type RangeDragStart, type RangeDragTarget } from '@/features/meteora/meteora.range-drag';
import { METEORA_COLORS, METEORA_TINTS } from '@/features/meteora/meteora.theme';
import { tokens } from '@/theme/tokens';

export function FormSection({
  title,
  caption,
  action,
  children,
}: {
  title: string;
  caption?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeading}>
        <View style={styles.sectionTitleBlock}>
          <Text style={styles.sectionTitle}>{title}</Text>
          {caption ? <Text style={styles.sectionCaption}>{caption}</Text> : null}
        </View>
        {action}
      </View>
      {children}
    </View>
  );
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  accessibilityLabel,
  disabled = false,
}: {
  value: T;
  options: {
    id: T;
    label: string;
    description?: string;
    icon?: keyof typeof MaterialIcons.glyphMap;
    strategy?: MeteoraStrategy;
  }[];
  onChange: (value: T) => void;
  accessibilityLabel: string;
  disabled?: boolean;
}) {
  return (
    <View
      style={styles.segmented}
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
    >
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <Pressable
            key={option.id}
            onPress={() => onChange(option.id)}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled }}
            accessibilityLabel={option.label}
            accessibilityHint={option.description}
            style={({ pressed }) => [
              styles.segment,
              selected && styles.segmentSelected,
              disabled && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            {option.strategy ? (
              <StrategyGlyph strategy={option.strategy} selected={selected} />
            ) : option.icon ? (
              <MaterialIcons
                name={option.icon}
                size={17}
                color={selected ? METEORA_COLORS.text : METEORA_COLORS.textDim}
              />
            ) : null}
            <Text style={[styles.segmentText, selected && styles.segmentTextSelected]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function StrategyGlyph({ strategy, selected }: { strategy: MeteoraStrategy; selected: boolean }) {
  return (
    <View style={styles.strategyGlyph} importantForAccessibility="no-hide-descendants">
      {Array.from({ length: 7 }, (_, index) => {
        const position = index / 6;
        const weight = liquidityDistributionWeight(strategy, position);
        const height = Math.min(14, 4 + Math.round(weight * 10));
        const firstHalf = index < 3;
        return (
          <View
            key={index}
            style={[
              styles.strategyGlyphBar,
              { height },
              selected && firstHalf ? styles.strategyGlyphPrimary : null,
              selected && !firstHalf ? styles.strategyGlyphAccent : null,
              !selected ? styles.strategyGlyphMuted : null,
            ]}
          />
        );
      })}
    </View>
  );
}

export function ChoiceChips<T extends string>({
  value,
  options,
  onChange,
  accessibilityLabel,
}: {
  value: T;
  options: { id: T; label: string; description?: string; disabled?: boolean }[];
  onChange: (value: T) => void;
  accessibilityLabel: string;
}) {
  return (
    <View
      style={styles.chips}
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
    >
      {options.map((option) => {
        const selected = value === option.id;
        const disabled = !!option.disabled;
        return (
          <Pressable
            key={option.id}
            onPress={() => onChange(option.id)}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled }}
            accessibilityLabel={option.label}
            accessibilityHint={option.description}
            style={({ pressed }) => [
              styles.chip,
              selected && styles.chipSelected,
              disabled && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[
              styles.chipText,
              selected && styles.chipTextSelected,
              disabled && styles.chipTextDisabled,
            ]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function TokenShortcut({
  label,
  onPress,
  accessibilityLabel,
  disabled,
}: {
  label: string;
  onPress?: () => void;
  accessibilityLabel: string;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || !onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={{ top: 8, bottom: 8 }}
      style={styles.shortcutButton}
    >
      <Text style={styles.shortcutText}>{label}</Text>
    </Pressable>
  );
}

export function TokenAmountField({
  symbol,
  iconUrl,
  iconReloadKey,
  venueIconUrl,
  value,
  balance,
  secondaryValue,
  error,
  hideErrorMessage,
  onChangeText,
  onBlur,
  onFocus,
  onMax,
  onHalf,
  onQuarter,
  calculated,
  estimated = false,
  withDivider = false,
  disabled,
  accent,
  dimmedNote,
}: {
  symbol: string;
  iconUrl: string | null;
  iconReloadKey?: string | number;
  venueIconUrl?: string | null;
  value: string;
  balance?: string | null;
  /** The dollar (or token-equivalent) value of the amount; when the Auto-Fill
   *  amount is still pending, the screen passes the waiting caption instead. */
  secondaryValue?: string;
  error?: string | null;
  hideErrorMessage?: boolean;
  onChangeText: (value: string) => void;
  onBlur: () => void;
  /** Tapping a worked-out ("auto") amount makes it the typed one. */
  onFocus?: () => void;
  onMax?: () => void;
  onHalf?: () => void;
  onQuarter?: () => void;
  /** The worked-out side of an Auto-Fill pair: dim value, small "auto" tag. */
  calculated?: boolean;
  estimated?: boolean;
  /** Hairline divider when the row follows another inside one bordered card. */
  withDivider?: boolean;
  disabled?: boolean;
  accent: string;
  /** #1151: a range wholly on one side dims the token that cannot go in —
   *  nothing is written into it, its row empties and this note ("Not needed")
   *  replaces the balance, the shortcuts and the dollar value. */
  dimmedNote?: string;
}) {
  const dimmed = !!dimmedNote;
  const hasBalance = balance !== undefined && balance !== null;
  return (
    <View>
      <View style={[styles.amountRow, withDivider && styles.amountRowDivider, (disabled || dimmed) && styles.disabled]}>
        <View style={styles.amountHeader}>
          <View style={styles.tokenIdentity}>
            <TokenIcon
              reloadKey={iconReloadKey}
              identity={{ iconUrl }}
              venueIconUrl={venueIconUrl}
              letter={symbol}
              size={22}
              tint={accent}
            />
            <Text style={styles.tokenSymbol}>{symbol}</Text>
            {calculated ? <Text style={styles.autoTag}>auto</Text> : null}
          </View>
          <TextInput
            value={value}
            onChangeText={onChangeText}
            onBlur={onBlur}
            onFocus={onFocus}
            editable={!disabled && !dimmed}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor={METEORA_COLORS.textFaint}
            accessibilityLabel={`${symbol} amount`}
            accessibilityHint={estimated
              ? `Estimated ${symbol} amount for the selected range and strategy. A live Auto-Fill quote is required before review.`
              : `Enter the amount of ${symbol} to use`}
            accessibilityState={{ disabled: !!disabled || dimmed }}
            style={[styles.amountInput, calculated && styles.amountInputCalculated, error && styles.amountInputError]}
          />
        </View>
        {dimmed ? (
          <View style={styles.amountDetail}>
            <Text style={styles.dimmedNoteText} numberOfLines={1}>{dimmedNote}</Text>
          </View>
        ) : hasBalance ? (
          <View style={styles.amountDetail}>
            <View style={styles.balanceBadge}>
              <MaterialIcons name="account-balance-wallet" size={12} color={METEORA_COLORS.textDim} />
              <Text
                style={styles.balanceText}
                numberOfLines={1}
                accessibilityLabel={`Available ${symbol} balance: ${balance}`}
              >
                {balance}
              </Text>
            </View>
            <TokenShortcut
              label="MAX"
              onPress={onMax}
              disabled={disabled}
              accessibilityLabel={`Use maximum spendable ${symbol}`}
            />
            <TokenShortcut
              label="50%"
              onPress={onHalf}
              disabled={disabled}
              accessibilityLabel={`Use half of available ${symbol}`}
            />
            <TokenShortcut
              label="25%"
              onPress={onQuarter}
              disabled={disabled}
              accessibilityLabel={`Use quarter of available ${symbol}`}
            />
            <View style={styles.amountDetailSpacer} />
            {secondaryValue ? (
              <Text style={styles.amountDetailValue} numberOfLines={1}>{secondaryValue}</Text>
            ) : null}
          </View>
        ) : null}
      </View>
      {error && !hideErrorMessage && !dimmed ? (
        <Text style={styles.errorText} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

export function AutoFillControl({
  value,
  onChange,
  compact = false,
  disabled = false,
  dimmed = false,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
  compact?: boolean;
  disabled?: boolean;
  /** #1151: a hand-set range wholly on one side takes Auto-Fill out of the
   *  way: dimmed with the "off for this range" label, switch off and
   *  untouchable until the range comes back around the price. */
  dimmed?: boolean;
}) {
  // #1149: on the Amount line the switch follows its label, link-dim like the
  // mock's lbl2 row; the full control keeps its caption.
  return (
    <View style={[styles.autoFill, compact && styles.autoFillCompact, (disabled || dimmed) && styles.disabled]}>
      {!compact ? (
        <View style={styles.autoFillCopy}>
          <Text style={styles.autoFillTitle} numberOfLines={1}>{dimmed ? 'Auto-Fill · off for this range' : 'Auto-Fill'}</Text>
          <Text style={styles.autoFillCaption}>Calculate the other pool token</Text>
        </View>
      ) : (
        <Text style={styles.autoFillTitleCompact} numberOfLines={1}>
          {dimmed ? 'Auto-Fill · off for this range' : 'Auto-Fill'}
        </Text>
      )}
      <Switch
        value={dimmed ? false : value}
        onValueChange={onChange}
        disabled={disabled || dimmed}
        accessibilityLabel={dimmed ? 'Auto-Fill is off for this range' : 'Auto-Fill the other pool token'}
        trackColor={{
          false: METEORA_COLORS.border,
          true: METEORA_TINTS.selected,
        }}
        thumbColor={value && !dimmed ? METEORA_COLORS.accent : METEORA_COLORS.textDim}
      />
    </View>
  );
}

export function RangeVisualization({
  bins,
  priceLabel,
  poolLiquidityBars = [],
  poolLiquidityState,
  onRetryPoolLiquidity,
  minLabel,
  maxLabel,
  currentLabel,
  tokenXSymbol,
  tokenYSymbol,
  minPercent = 22,
  maxPercent = 78,
  currentPercent = 50,
  dragBinSpan = 68,
  dragLimits,
  onDraggingChange,
  tokenMode = 'both',
  onAdjustMin,
  onAdjustMax,
  onShiftRange,
  interactive = true,
}: {
  /** One bar per selected-range bin, from getMeteoraOwnLiquidityPreview. */
  bins: readonly MeteoraOwnLiquidityBin[];
  /** Price line slot between the bins, clamped to [0, bins.length]. */
  priceLabel: string;
  poolLiquidityBars?: readonly number[];
  /** Never present a pending/failed SDK read as a zero-liquidity strip. */
  poolLiquidityState?: 'loading' | 'error';
  onRetryPoolLiquidity?: () => void;
  minLabel: string;
  maxLabel: string;
  currentLabel: string;
  tokenXSymbol?: string;
  tokenYSymbol?: string;
  minPercent?: number;
  maxPercent?: number;
  currentPercent?: number;
  dragBinSpan?: number;
  dragLimits?: RangeDragStart['limits'];
  onDraggingChange?: (dragging: boolean) => void;
  tokenMode?: MeteoraPositionTokenMode;
  onAdjustMin?: (deltaBins: number) => number | void;
  onAdjustMax?: (deltaBins: number) => number | void;
  onShiftRange?: (deltaBins: number) => number | void;
  interactive?: boolean;
}) {
  const session = useRef<RangeDragStart | null>(null);
  const [preview, setPreview] = useState<ReturnType<typeof projectRangeDrag> | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const geometry = preview ?? rangeHandleGeometry(minPercent, maxPercent, currentPercent);
  const { minPercent: safeMin, maxPercent: safeMax, currentPercent: safeCurrent } = geometry;
  const visibleSpan = preview?.binSpan ?? dragBinSpan;
  const current = preview?.currentPercent ?? currentPercent;
  const currentInViewport = Number.isFinite(current) && current >= 3 && current <= 97;
  const distance = (safeMax - safeMin) * trackWidth / 100;
  const { centerWidth, edgeOffset } = rangeHitAreas(distance);

  // Keep the form, expensive price math and quote requests out of the move
  // path. The screen remains authoritative when a gesture is committed.
  const drag: DragHandler = (target, phase, dx) => {
    if (phase === 'start') {
      if (!interactive || session.current) return;
      session.current = { target, trackWidth, binSpan: dragBinSpan, minPercent, maxPercent, currentPercent, limits: dragLimits };
      onDraggingChange?.(true);
      return;
    }
    const start = session.current;
    if (!start || start.target !== target) return;
    const next = projectRangeDrag(start, dx);
    if (phase === 'move') {
      setPreview(previous => previous?.delta === next.delta ? previous : next);
      return;
    }
    session.current = null;
    setPreview(null);
    if (phase === 'release' && interactive && next.delta) {
      const adjust = target === 'center' ? onShiftRange : target === 'min' ? onAdjustMin : onAdjustMax;
      adjust?.(next.delta);
    }
    onDraggingChange?.(false);
  };
  useEffect(() => {
    if (!interactive && session.current) {
      session.current = null;
      setPreview(null);
      onDraggingChange?.(false);
    }
  }, [interactive, onDraggingChange]);
  const interactiveMin = interactive && !!onAdjustMin;
  const interactiveMax = interactive && !!onAdjustMax;
  const interactiveCenter = interactive && !!onShiftRange;
  const hasInteractiveHandle = interactiveMin || interactiveMax;
  // Both histograms share the viewport. Handles identify bin centers, so
  // extend the bars half a bin beyond each outer center.
  const halfBin = Math.min(3, 47 / Math.max(1, visibleSpan));
  const inset = 3 - halfBin;
  const pricePercent = safeCurrent;
  // Keep the price value on the canvas: anchored at the edges like the mock.
  const priceLabelAlignment = pricePercent < 8 || pricePercent > 92 ? styles.ownPriceLabelEdge : styles.ownPriceLabelMiddle;
  const modeDescription = tokenMode === 'x_only'
    ? `${tokenXSymbol ?? 'Token X'}-only deposit. `
    : tokenMode === 'y_only'
      ? `${tokenYSymbol ?? 'Token Y'}-only deposit. `
      : '';

  // Keep the existing histogram nodes while their wrappers move. Bin
  // allocations are recalculated from the canonical selection on release.
  const activeIndex = !preview && currentInViewport ? Math.round((safeCurrent - safeMin) * visibleSpan / 94) : -1;
  const ownBars = useMemo(() => bins.map((bin, index) => (
    <View
      key={index}
      testID={`meteora-liquidity-bar-${index}`}
      style={[
        styles.ownLiquidityBar,
        {
          height: bin.height > 0 ? Math.max(3, bin.height * OWN_LIQUIDITY_BAR_BAND) : 0,
          backgroundColor: activeIndex === index
            ? METEORA_COLORS.accent : bin.belowPrice ? METEORA_COLORS.text : METEORA_COLORS.primary,
          opacity: bin.belowPrice ? 0.8 : 0.65,
        },
      ]}
    />
  )), [bins, activeIndex]);
  const poolBars = useMemo(() => poolLiquidityBars.map((height, index) => (
    <View
      key={`pool-${index}`}
      testID={`meteora-pool-liquidity-bar-${index}`}
      style={[styles.poolLiquidityBar, { height: height > 0 ? Math.max(1, height * 22) : 1 }]}
    />
  )), [poolLiquidityBars]);

  return (
    <View
      style={styles.rangeCard}
      testID="meteora-range-selector"
      accessibilityLabel={
        `${hasInteractiveHandle ? 'Price range' : 'Fixed price range'}. `
        + `${modeDescription}Minimum ${minLabel}. Current ${currentLabel}. Maximum ${maxLabel}.`
      }
    >
      <View style={styles.ownLiquidityLayer} importantForAccessibility="no-hide-descendants">
        <View style={[styles.ownLiquidityBars, { left: `${safeMin - halfBin}%`, right: `${100 - safeMax - halfBin}%` }]}>
          {ownBars}
        </View>
        {preview ? (
          <Text style={[styles.ownPriceLabel, styles.ownPriceLabelMiddle, { left: '50%' }]}>{preview.binCount} bins</Text>
        ) : currentInViewport && bins.length > 0 ? (
          <>
            <View style={[styles.ownPriceLine, { left: `${pricePercent}%` }]} />
            <Text
              style={[styles.ownPriceLabel, priceLabelAlignment, { left: `${pricePercent}%` }]}
              numberOfLines={1}
            >
              {priceLabel}
            </Text>
          </>
        ) : null}
      </View>
      {poolLiquidityState === 'error' ? (
        <Pressable
          style={styles.poolLiquidityStrip}
          onPress={onRetryPoolLiquidity}
          accessibilityRole="button"
          accessibilityLabel="Retry pool liquidity"
        >
          <Text style={styles.poolLiquidityStripText} testID="meteora-pool-liquidity-status">
            Pool liquidity unavailable. Tap to retry.
          </Text>
        </Pressable>
      ) : poolLiquidityState === 'loading' ? (
        <View style={[styles.poolLiquidityStrip, styles.poolLiquiditySkeleton]} testID="meteora-pool-liquidity-status" />
      ) : (
        <View style={styles.poolLiquidityChart} importantForAccessibility="no-hide-descendants">
          <View style={[styles.poolBinRow, { left: `${preview?.poolLeft ?? inset}%`, right: `${preview?.poolRight ?? inset}%` }]}>
            {poolBars}
          </View>
          {preview ? <View pointerEvents="none" style={[styles.dragSelection, {
            left: `${safeMin - halfBin}%`, right: `${100 - safeMax - halfBin}%`,
          }]} /> : null}
          {currentInViewport ? <View style={[styles.poolLiquidityMarker, { left: `${safeCurrent}%` }]} /> : null}
        </View>
      )}
      <View
        style={styles.rangeTrack}
        testID="meteora-allocation-track"
        onLayout={({ nativeEvent }) => {
          setTrackWidth(nativeEvent.layout.width);
        }}
      >
        <View pointerEvents="none" style={styles.trackBase} />
        {interactiveCenter && centerWidth > 0 ? (
          <AdjustableHandle
            label="Move liquidity range"
            testID="meteora-center-handle"
            value={`${minLabel} to ${maxLabel}`}
            percent={(safeMin + safeMax) / 2}
            touchWidth={centerWidth}
            target="center"
            onDrag={drag}
            onAdjust={onShiftRange!}
            center
          />
        ) : null}
        <View pointerEvents="none"
          style={[
            styles.rangeSelected,
            { left: `${safeMin}%`, right: `${100 - safeMax}%` },
          ]}
          testID="meteora-pool-range-track"
        />
        {hasInteractiveHandle ? (
          <>
            {interactiveMin ? (
              <AdjustableHandle
                label="Minimum price"
                testID="meteora-min-handle"
                value={minLabel}
                percent={safeMin}
                target="min"
                touchOffset={-edgeOffset}
                gripOffset={distance < 18 ? -9 : 0}
                onDrag={drag}
                onAdjust={onAdjustMin!}
              />
            ) : null}
            {interactiveMax ? (
              <AdjustableHandle
                label="Maximum price"
                testID="meteora-max-handle"
                value={maxLabel}
                percent={safeMax}
                target="max"
                touchOffset={edgeOffset}
                gripOffset={distance < 18 ? 9 : 0}
                onDrag={drag}
                onAdjust={onAdjustMax!}
              />
            ) : null}
          </>
        ) : (
          <>
            <View style={[styles.handleTouch, styles.handleTouchStatic, { left: `${safeMin}%` }]}>
              <View style={styles.handleKnobStatic} />
            </View>
            <View style={[styles.handleTouch, styles.handleTouchStatic, { left: `${safeMax}%` }]}>
              <View style={styles.handleKnobStatic} />
            </View>
          </>
        )}
      </View>
    </View>
  );
}

/** A small uppercase section label — the mock's `.lbl2` line, right side optional. */
export function FormLabelLine({ left, right }: { left: string; right?: ReactNode }) {
  return (
    <View style={styles.formLabelLine}>
      <Text style={styles.formLabelText} numberOfLines={1}>{left}</Text>
      {right ? <View style={styles.formLabelRight}>{right}</View> : null}
    </View>
  );
}

const SHAPE_TILES: { id: MeteoraStrategy; label: string; glyph: number[] }[] = [
  { id: 'spot', label: 'Spot', glyph: [10, 10, 10, 10, 10, 10, 10] },
  { id: 'curve', label: 'Curve', glyph: [3, 6, 10, 14, 10, 6, 3] },
  { id: 'bid_ask', label: 'Bid Ask', glyph: [14, 9, 5, 3, 5, 9, 14] },
];

/** The mock's shape row: three 56px tiles, each just its glyph and name. */
export function StrategyShapeTiles({
  value,
  onChange,
  disabled = false,
  accessibilityLabel,
}: {
  value: MeteoraStrategy;
  onChange: (strategy: MeteoraStrategy) => void;
  disabled?: boolean;
  accessibilityLabel: string;
}) {
  return (
    <View
      testID="meteora-strategy-shapes"
      style={styles.shapeTiles}
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
    >
      {SHAPE_TILES.map((tile) => {
        const selected = tile.id === value;
        return (
          <Pressable
            key={tile.id}
            onPress={() => onChange(tile.id)}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled }}
            accessibilityLabel={tile.label}
            style={({ pressed }) => [
              styles.shapeTile,
              selected && styles.shapeTileSelected,
              disabled && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.shapeGlyph} importantForAccessibility="no-hide-descendants">
              {tile.glyph.map((height, index) => (
                <View key={index} style={[styles.shapeGlyphBar, { height }]} />
              ))}
            </View>
            <Text style={styles.shapeTileLabel}>{tile.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const OWN_LIQUIDITY_BAR_BAND = 52;

type DragHandler = (target: RangeDragTarget, phase: 'start' | 'move' | 'release' | 'cancel', dx: number) => void;

function AdjustableHandle({
  label, testID, value, percent, target, onDrag, onAdjust, center = false, touchWidth, touchOffset = 0, gripOffset = 0,
}: {
  label: string;
  testID: string;
  value: string;
  percent: number;
  target: RangeDragTarget;
  onDrag: DragHandler;
  onAdjust: (deltaBins: number) => number | void;
  center?: boolean;
  touchWidth?: number;
  touchOffset?: number;
  gripOffset?: number;
}) {
  const pointer = useRef<{ x: number; id: number } | null>(null);
  const dragRef = useRef(onDrag);
  dragRef.current = onDrag;
  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => dragRef.current(target, 'start', 0),
    onPanResponderMove: (_, gesture) => dragRef.current(target, 'move', gesture.dx),
    onPanResponderRelease: (_, gesture) => dragRef.current(target, 'release', gesture.dx),
    onPanResponderTerminate: () => dragRef.current(target, 'cancel', 0),
  }), [target]);

  return (
    <View
      {...(Platform.OS === 'web' ? {} : panResponder.panHandlers)}
      onPointerDown={Platform.OS === 'web' ? (event) => {
        if (pointer.current) return;
        pointer.current = { x: event.nativeEvent.pageX, id: event.nativeEvent.pointerId };
        onDrag(target, 'start', 0);
        const element = event.currentTarget as unknown as {
          setPointerCapture?: (pointerId: number) => void;
        };
        element.setPointerCapture?.(event.nativeEvent.pointerId);
      } : undefined}
      onPointerMove={Platform.OS === 'web' ? (event) => {
        if (!pointer.current || pointer.current.id !== event.nativeEvent.pointerId) return;
        onDrag(target, 'move', event.nativeEvent.pageX - pointer.current.x);
      } : undefined}
      onPointerUp={Platform.OS === 'web' ? (event) => {
        if (!pointer.current || pointer.current.id !== event.nativeEvent.pointerId) return;
        const dx = event.nativeEvent.pageX - pointer.current.x;
        pointer.current = null;
        onDrag(target, 'release', dx);
        // The browser releases pointer capture automatically on pointerup.
      } : undefined}
      onPointerCancel={Platform.OS === 'web' ? (event) => {
        if (!pointer.current || pointer.current.id !== event.nativeEvent.pointerId) return;
        pointer.current = null;
        onDrag(target, 'cancel', 0);
      } : undefined}
      testID={testID}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: value }}
      accessibilityActions={[
        { name: 'decrement', label: `Decrease ${label.toLowerCase()}` },
        { name: 'increment', label: `Increase ${label.toLowerCase()}` },
      ]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === 'decrement' || nativeEvent.actionName === 'increment') {
          onAdjust(nativeEvent.actionName === 'increment' ? 1 : -1);
        }
      }}
      style={[styles.handleTouch, { marginLeft: -22 + touchOffset }, center && styles.centerHandleTouch, touchWidth != null &&
        { width: touchWidth, marginLeft: -touchWidth / 2 }, { left: `${percent}%` }]}
    >
      <View style={[styles.handleKnob, { left: -touchOffset, top: gripOffset }, center && styles.centerHandleKnob]}>
        <View style={styles.handleGrip} />
        {center && <><View style={styles.handleGrip} /><View style={styles.handleGrip} /></>}
      </View>
    </View>
  );
}

export function PriceField({
  label,
  value,
  displayValue,
  suffix,
  error,
  hideErrorMessage = false,
  disabled = false,
  onChangeText,
  onBlur,
  onStep,
}: {
  label: string;
  value: string;
  /** Compact label only; the editor keeps the unrounded value. */
  displayValue?: string;
  suffix: string;
  error?: string | null;
  hideErrorMessage?: boolean;
  disabled?: boolean;
  onChangeText: (value: string) => void;
  onBlur: () => void;
  onStep: (direction: 'decrement' | 'increment') => void;
}) {
  const [editorOpen, setEditorOpen] = useState(false);
  const shortLabel = label.replace(/ Price$/, '') || label;
  return (
    <View style={[styles.priceFieldWrap, disabled && styles.disabled]}>
      <View
        testID={`meteora-price-field-${shortLabel.toLowerCase()}`}
        style={[styles.priceFieldCard, editorOpen && styles.priceFieldCardEditing, error && styles.fieldError]}
      >
        <Text style={styles.priceFieldCaption} numberOfLines={1}>
          {shortLabel} · {suffix}
        </Text>
        <View style={styles.priceFieldRow}>
          <TextInput
            value={editorOpen ? value : (displayValue ?? value ?? '—')}
            onChangeText={onChangeText}
            onFocus={() => setEditorOpen(true)}
            onBlur={() => {
              setEditorOpen(false);
              onBlur();
            }}
            editable={!disabled}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor={METEORA_COLORS.textFaint}
            accessibilityLabel={label}
            style={styles.priceFieldValue}
          />
          <View style={styles.priceFieldSteppers}>
            <Pressable
              onPress={() => onStep('decrement')}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={`Decrease ${label.toLowerCase()} by one bin`}
              style={styles.priceStepButton}
            >
              <Text style={styles.priceStepText}>−</Text>
            </Pressable>
            <Pressable
              onPress={() => onStep('increment')}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={`Increase ${label.toLowerCase()} by one bin`}
              style={styles.priceStepButton}
            >
              <Text style={styles.priceStepText}>+</Text>
            </Pressable>
          </View>
        </View>
      </View>
      {error && !hideErrorMessage ? <Text style={styles.errorText} accessibilityRole="alert">{error}</Text> : null}
    </View>
  );
}

export function InlineNotice({
  tone,
  title,
  message,
}: {
  tone: 'info' | 'warning' | 'error' | 'success' | 'pending';
  title: string;
  message: string;
}) {
  const icon = tone === 'success'
    ? 'check-circle'
    : tone === 'error'
      ? 'error'
      : tone === 'warning'
        ? 'warning'
        : tone === 'pending'
          ? 'schedule'
          : 'info';
  return (
    <View
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
      accessibilityLiveRegion={tone === 'error' ? 'assertive' : 'polite'}
      style={[
        styles.notice,
        tone === 'error' && styles.noticeError,
        tone === 'warning' && styles.noticeWarning,
        tone === 'success' && styles.noticeSuccess,
        tone === 'pending' && styles.noticePending,
      ]}
    >
      <MaterialIcons
        name={icon}
        size={18}
        color={
          tone === 'error'
            ? METEORA_COLORS.negative
            : tone === 'warning'
              ? METEORA_COLORS.warning
              : tone === 'success'
                ? METEORA_COLORS.positive
                : METEORA_COLORS.accent
        }
      />
      <View style={styles.noticeCopy}>
        <Text style={styles.noticeTitle}>{title}</Text>
        <Text style={styles.noticeMessage}>{message}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 8,
    paddingVertical: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: METEORA_COLORS.border,
  },
  sectionHeading: {
    minHeight: 28,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  sectionTitleBlock: {
    flex: 1,
    gap: 3,
  },
  sectionTitle: {
    color: METEORA_COLORS.text,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '800',
  },
  sectionCaption: {
    color: METEORA_COLORS.textDim,
    fontSize: 12,
    lineHeight: 17,
  },
  segmented: {
    minHeight: 44,
    flexDirection: 'row',
    padding: 4,
    borderRadius: tokens.radius.md,
    backgroundColor: METEORA_COLORS.surfaceQuiet,
  },
  segment: {
    minHeight: 36,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: tokens.radius.md,
    paddingHorizontal: 7,
  },
  segmentSelected: {
    backgroundColor: METEORA_COLORS.surfaceLift,
    borderWidth: 1,
    borderColor: METEORA_TINTS.selectedBorder,
  },
  segmentText: {
    color: METEORA_COLORS.textDim,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  segmentTextSelected: {
    color: METEORA_COLORS.text,
  },
  strategyGlyph: {
    height: 14,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 1,
  },
  strategyGlyphBar: {
    width: 2,
    minHeight: 5,
    borderRadius: 1,
  },
  strategyGlyphPrimary: {
    backgroundColor: METEORA_COLORS.primary,
  },
  strategyGlyphAccent: {
    backgroundColor: METEORA_COLORS.accent,
  },
  strategyGlyphMuted: {
    backgroundColor: METEORA_COLORS.textFaint,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 44,
    minWidth: 70,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    backgroundColor: METEORA_COLORS.surface,
  },
  chipSelected: {
    borderColor: METEORA_COLORS.primary,
    backgroundColor: METEORA_TINTS.selected,
  },
  chipText: {
    color: METEORA_COLORS.textDim,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  chipTextSelected: {
    color: METEORA_COLORS.text,
  },
  chipTextDisabled: {
    color: METEORA_COLORS.textFaint,
  },
  // #1149 amount row: two lines inside the bordered Amount card. Line one is
  // the token (with the "auto" tag) and the amount; line two is the balance,
  // the MAX · 50% · 25% shortcuts and the value of the amount.
  tokenIdentity: {
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tokenSymbol: {
    color: METEORA_COLORS.text,
    fontSize: 15,
    lineHeight: 19,
    fontWeight: '600',
  },
  autoTag: {
    color: METEORA_COLORS.textDim,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    borderWidth: 1,
    borderRadius: 4,
    borderColor: METEORA_COLORS.border,
    paddingHorizontal: 4,
    marginLeft: 2,
  },
  amountRow: {
    paddingTop: 6,
    paddingBottom: 4,
  },
  amountRowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: METEORA_COLORS.border,
  },
  amountHeader: {
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  amountInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 26,
    paddingVertical: 0,
    color: METEORA_COLORS.text,
    fontFamily: 'monospace',
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '700',
    textAlign: 'right',
  },
  amountInputCalculated: {
    color: METEORA_COLORS.textDim,
  },
  amountInputError: {
    color: METEORA_COLORS.negative,
  },
  amountDetail: {
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 12,
  },
  balanceBadge: {
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  balanceText: {
    flexShrink: 1,
    color: METEORA_COLORS.text,
    fontFamily: 'monospace',
    fontSize: 12,
    lineHeight: 16,
  },
  shortcutButton: {
    minWidth: 26,
    justifyContent: 'center',
  },
  shortcutText: {
    color: METEORA_COLORS.textFaint,
    fontFamily: 'monospace',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  amountDetailSpacer: {
    flex: 1,
  },
  amountDetailValue: {
    flexShrink: 1,
    color: METEORA_COLORS.textFaint,
    fontFamily: 'monospace',
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'right',
  },
  // #1151: the dimmed token row's "Not needed" note.
  dimmedNoteText: {
    color: METEORA_COLORS.textDim,
    fontFamily: 'monospace',
    fontSize: 12,
    lineHeight: 16,
  },
  autoFill: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 2,
  },
  autoFillCompact: {
    minHeight: 32,
    flexDirection: 'row',
    justifyContent: 'flex-start',
    gap: 8,
    flexShrink: 0,
  },
  autoFillCopy: {
    flex: 1,
  },
  autoFillTitle: {
    color: METEORA_COLORS.text,
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '700',
  },
  autoFillTitleCompact: {
    color: METEORA_COLORS.textDim,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  autoFillCaption: {
    color: METEORA_COLORS.textDim,
    fontSize: 11,
    lineHeight: 16,
  },
  rangeCard: {
    paddingTop: 2,
    paddingBottom: 2,
    overflow: 'visible',
  },
  formLabelLine: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  formLabelText: {
    flexShrink: 1,
    color: METEORA_COLORS.textFaint,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    fontFamily: 'monospace',
    textTransform: 'uppercase',
  },
  formLabelRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  formLabelHint: {
    color: METEORA_COLORS.textDim,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  formLabelLink: {
    color: METEORA_COLORS.accent,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  shapeTiles: {
    flexDirection: 'row',
    gap: 8,
  },
  shapeTile: {
    flex: 1,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    backgroundColor: METEORA_COLORS.surfaceLift,
  },
  shapeTileSelected: {
    borderColor: METEORA_COLORS.primary,
    backgroundColor: METEORA_TINTS.selected,
  },
  shapeGlyph: {
    height: 16,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 1,
  },
  shapeGlyphBar: {
    width: 3,
    borderRadius: 1,
    backgroundColor: METEORA_COLORS.textDim,
  },
  shapeTileLabel: {
    color: METEORA_COLORS.text,
    fontSize: 14,
    lineHeight: 16,
    fontWeight: '700',
  },
  // Top preview layer: the person's own liquidity, one bar per selected bin,
  // ink below the price and dim above it, with the price value over a dashed
  // line (mock `rangeChart`).
  ownLiquidityLayer: {
    height: 66,
    position: 'relative',
    marginBottom: 2,
  },
  ownLiquidityBars: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 14,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 1,
  },
  ownLiquidityBar: {
    flex: 1,
    minWidth: 0,
    borderTopLeftRadius: 1,
    borderTopRightRadius: 1,
  },
  ownPriceLine: {
    position: 'absolute',
    top: 10,
    bottom: 0,
    width: 1,
    marginLeft: -0.5,
    borderLeftWidth: 1,
    borderLeftColor: METEORA_COLORS.accent,
    borderStyle: 'dashed',
    opacity: 0.85,
  },
  ownPriceLabel: {
    position: 'absolute',
    top: 0,
    color: METEORA_COLORS.accent,
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 12,
  },
  ownPriceLabelMiddle: {
    transform: [{ translateX: '-50%' }],
  },
  ownPriceLabelEdge: {
    transform: [{ translateX: '-100%' }],
    marginLeft: -2,
  },
  dragSelection: {
    position: 'absolute', top: 0, bottom: 0,
    backgroundColor: METEORA_COLORS.accent, opacity: 0.15,
  },
  poolLiquidityChart: {
    overflow: 'hidden',
    height: 30,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 1,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: METEORA_COLORS.border,
    paddingTop: 4,
    position: 'relative',
  },
  poolBinRow: {
    position: 'absolute', bottom: 0, flexDirection: 'row', alignItems: 'flex-end', gap: 1,
  },
  poolLiquidityBar: {
    flex: 1,
    minWidth: 0,
    borderTopLeftRadius: 1,
    borderTopRightRadius: 1,
    backgroundColor: METEORA_COLORS.textDim,
    opacity: 0.5,
  },
  poolLiquidityMarker: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: METEORA_COLORS.accent,
  },
  // The SDK read's own states live inside the strip: loading shows a plain
  // skeleton bar, failure turns the strip into the tap-to-retry control.
  poolLiquidityStrip: {
    height: 30,
    marginTop: 8,
    justifyContent: 'center',
  },
  poolLiquiditySkeleton: {
    borderRadius: 6,
    backgroundColor: METEORA_COLORS.border,
    opacity: 0.35,
  },
  poolLiquidityStripText: {
    color: METEORA_COLORS.textDim,
    fontSize: 11,
    lineHeight: 15,
    textAlign: 'center',
  },
  rangeTrack: {
    height: 24,
    marginTop: -6,
    justifyContent: 'center',
  },
  trackBase: { height: 4, borderRadius: 2, backgroundColor: METEORA_COLORS.border },
  // The band that marks the selected range on the pool's liquidity strip is
  // the mock's orange hint strip; the round end handles sit on it.
  rangeSelected: {
    position: 'absolute',
    height: 6,
    borderRadius: 3,
    backgroundColor: METEORA_COLORS.hint,
  },
  handleTouch: {
    ...(Platform.OS === 'web' ? { touchAction: 'none' as const } : {}),
    position: 'absolute',
    top: -10,
    width: 44,
    height: 44,
    marginLeft: -22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleKnob: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: METEORA_COLORS.screen,
    backgroundColor: METEORA_COLORS.text,
  },
  handleGrip: {
    width: 2,
    height: 8,
    borderRadius: 1,
    backgroundColor: METEORA_COLORS.surfaceQuiet,
    opacity: 0.75,
  },
  centerHandleKnob: {
    width: 28,
    height: 14,
    flexDirection: 'row',
    gap: 3,
    borderRadius: 7,
    borderWidth: 0,
    backgroundColor: METEORA_COLORS.text,
  },
  centerHandleTouch: {
    zIndex: 3,
  },
  handleTouchStatic: {
    width: 16,
    marginLeft: -8,
  },
  handleKnobStatic: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: METEORA_COLORS.screen,
    backgroundColor: METEORA_COLORS.text,
    opacity: 0.85,
  },
  priceFieldWrap: {
    flex: 1,
    gap: 6,
  },
  // Min/Max card (mock `.fld2`): caption with the signed percent, mono price,
  // and − / + one-bin steppers; open editing carries the selection outline.
  priceFieldCard: {
    minHeight: 60,
    paddingTop: 6,
    paddingBottom: 6,
    paddingLeft: 12,
    paddingRight: 8,
    justifyContent: 'center',
    gap: 2,
    borderWidth: 1,
    borderRadius: 8,
    borderColor: METEORA_COLORS.border,
    backgroundColor: METEORA_COLORS.surfaceLift,
  },
  priceFieldCardEditing: {
    borderColor: METEORA_COLORS.primary,
    backgroundColor: METEORA_TINTS.selected,
  },
  priceFieldCaption: {
    color: METEORA_COLORS.textFaint,
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 14,
  },
  priceFieldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  priceFieldValue: {
    flex: 1,
    minWidth: 0,
    height: 32,
    paddingVertical: 0,
    color: METEORA_COLORS.text,
    fontFamily: 'monospace',
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '700',
  },
  priceFieldSteppers: {
    flexDirection: 'row',
    gap: 4,
  },
  priceStepButton: {
    width: 32,
    height: 32,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  priceStepText: {
    color: METEORA_COLORS.textDim,
    fontFamily: 'monospace',
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '600',
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: tokens.radius.md,
    borderWidth: 1,
    borderColor: METEORA_TINTS.infoBorder,
    backgroundColor: METEORA_TINTS.info,
  },
  noticeError: {
    borderColor: METEORA_TINTS.negativeBorder,
    backgroundColor: METEORA_TINTS.negative,
  },
  noticeWarning: {
    borderColor: METEORA_TINTS.warningBorder,
    backgroundColor: METEORA_TINTS.warning,
  },
  noticeSuccess: {
    borderColor: METEORA_TINTS.positiveBorder,
    backgroundColor: METEORA_TINTS.positive,
  },
  noticePending: {
    borderColor: METEORA_TINTS.infoBorder,
    backgroundColor: METEORA_TINTS.info,
  },
  noticeCopy: {
    flex: 1,
    gap: 2,
  },
  noticeTitle: {
    color: METEORA_COLORS.text,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '800',
  },
  noticeMessage: {
    color: METEORA_COLORS.textDim,
    fontSize: 11,
    lineHeight: 16,
  },
  fieldError: {
    borderColor: METEORA_COLORS.negative,
  },
  errorText: {
    marginTop: 5,
    marginLeft: 3,
    color: METEORA_COLORS.negative,
    fontSize: 11,
    lineHeight: 15,
  },
  disabled: {
    opacity: 0.48,
  },
  pressed: {
    opacity: 0.78,
  },
});
