import {
  applyRangeEdgeBinDelta,
  METEORA_RANGE_VISUAL_MIN_PERCENT,
  METEORA_RANGE_VISUAL_MAX_PERCENT,
  compareDecimalStrings,
  decimalToAtomic,
  formatPoolPrice,
  isPositiveDecimal,
  movePriceByBins,
  type MeteoraAutoFillAmounts,
  type MeteoraPositionDraft,
} from './meteora.form';
import { METEORA_BETA_MAX_POSITION_BINS, priceForPoolBin, resolveManualRangeForDisplay, type MeteoraExecutionPoolState } from '@myboon/shared/meteora';
import { isEmptyTokenAmount } from './meteora.position-validation';

export function mergePositionDraftPatch(
  draft: MeteoraPositionDraft,
  patch: Partial<MeteoraPositionDraft>,
): MeteoraPositionDraft {
  const changed = (Object.keys(patch) as (keyof MeteoraPositionDraft)[])
    .some((key) => patch[key] !== draft[key]);
  return changed ? { ...draft, ...patch } : draft;
}

/** Build each drag step from the latest draft so batched movements accumulate. */
export function rangeBinDeltaPatch(
  draft: MeteoraPositionDraft,
  input: { currentPrice: string | null; binStep: number; edge: 'min' | 'max'; deltaBins: number },
): Partial<MeteoraPositionDraft> {
  const adjusted = applyRangeEdgeBinDelta({
    ...input,
    minPrice: draft.requestedMinPrice,
    maxPrice: draft.requestedMaxPrice,
  });
  return adjusted ? {
    preset: 'manual',
    requestedMinPrice: adjusted.minPrice,
    requestedMaxPrice: adjusted.maxPrice,
  } : {};
}

/**
 * Gesture steps use canonical SDK bin ids once pool state is available. This
 * prevents a rounded display price from snapping outward on the next step.
 */
export function rangePoolBinAdjustment(
  draft: MeteoraPositionDraft,
  input: { poolState: MeteoraExecutionPoolState; edge: 'min' | 'max'; deltaBins: number },
) {
  if (!Number.isSafeInteger(input.deltaBins) || input.deltaBins === 0) return null;
  try {
    const range = resolveManualRangeForDisplay(
      input.poolState, draft.requestedMinPrice, draft.requestedMaxPrice,
    );
    const movingMin = input.edge === 'min';
    const widthChange = movingMin ? -input.deltaBins : input.deltaBins;
    const width = Math.max(2, Math.min(METEORA_BETA_MAX_POSITION_BINS, range.binCount + widthChange));
    const delta = (width - range.binCount) * (movingMin ? -1 : 1);
    if (!delta || Math.sign(delta) !== Math.sign(input.deltaBins)) return null;
    const minBinId = movingMin ? range.minBinId + delta : range.minBinId;
    const maxBinId = movingMin ? range.maxBinId : range.maxBinId + delta;
    if (minBinId < (input.poolState.protocolMinBinId ?? -Infinity)
      || maxBinId > (input.poolState.protocolMaxBinId ?? Infinity)) return null;
    return {
      delta,
      patch: {
        preset: 'manual' as const,
        requestedMinPrice: priceForPoolBin(input.poolState, minBinId),
        requestedMaxPrice: priceForPoolBin(input.poolState, maxBinId),
      },
    };
  } catch {
    return null;
  }
}

export function rangePoolBinDeltaPatch(
  draft: MeteoraPositionDraft, input: Parameters<typeof rangePoolBinAdjustment>[1],
): Partial<MeteoraPositionDraft> {
  return rangePoolBinAdjustment(draft, input)?.patch ?? {};
}

/** Translate both canonical edges together, preserving the executable width. */
export function rangePoolBinShiftPatch(
  draft: MeteoraPositionDraft,
  poolState: MeteoraExecutionPoolState,
  deltaBins: number,
): Partial<MeteoraPositionDraft> {
  if (!Number.isSafeInteger(deltaBins) || deltaBins === 0) return {};
  try {
    const range = resolveManualRangeForDisplay(poolState, draft.requestedMinPrice, draft.requestedMaxPrice);
    if (range.minBinId + deltaBins < (poolState.protocolMinBinId ?? -Infinity)
      || range.maxBinId + deltaBins > (poolState.protocolMaxBinId ?? Infinity)) return {};
    return {
      preset: 'manual',
      requestedMinPrice: priceForPoolBin(poolState, range.minBinId + deltaBins),
      requestedMaxPrice: priceForPoolBin(poolState, range.maxBinId + deltaBins),
    };
  } catch {
    return {};
  }
}

/**
 * Blur-snap for a typed range price, following meteora.ag: the value floors to
 * the bin edge at or below it (bin step 10: 58.5 becomes the 58.45… bin, shown
 * as 58.45). Flooring also keeps a min edge aligned with
 * resolveManualRangeForDisplay, which anchors the min at the bin at or below.
 * Returns null when the input is unusable or the pool grid is unavailable.
 */
export function meteoraFloorPriceToBin(
  value: string,
  poolState: MeteoraExecutionPoolState | null,
  currentPrice: string | null,
  binStep: number,
): string | null {
  if (!isPositiveDecimal(value)) return null;
  if (poolState) {
    try {
      const step = 1 + Math.max(1, poolState.binStep) / 10_000;
      const offset = Math.log(Number(value) / Number(poolState.activePrice)) / Math.log(step);
      if (!Number.isFinite(offset)) return null;
      let binId = poolState.activeBinId + Math.floor(offset);
      // Log rounding must not fall one bin under an exact edge.
      if (compareDecimalStrings(priceForPoolBin(poolState, binId + 1), value) <= 0) binId += 1;
      const floored = priceForPoolBin(poolState, binId);
      return compareDecimalStrings(floored, value) <= 0 ? floored : null;
    } catch {
      return null;
    }
  }
  if (!currentPrice || !isPositiveDecimal(currentPrice)
    || !Number.isSafeInteger(binStep) || binStep < 1) return null;
  const offset = Math.log(Number(value) / Number(currentPrice)) / Math.log(1 + Math.max(1, binStep) / 10_000);
  if (!Number.isFinite(offset)) return null;
  const floored = movePriceByBins(currentPrice, binStep, Math.floor(offset));
  return floored && compareDecimalStrings(floored, value) <= 0 ? floored : null;
}

/** Round down at the token's precision, including for a one-atomic-unit balance.
 *  MAX passes divisor 1 (with the native set-aside reserved), 50% divisor 2 and
 *  25% divisor 4 of the plain balance — the percent shortcuts never reserve. */
export function amountFromBalance(
  balance: string | null | undefined,
  decimals: number,
  divisor: 1 | 2 | 4,
  reserve = '0',
): string | null {
  if (!balance || !isPositiveDecimal(balance)) return null;
  try {
    const balanceAtomic = BigInt(decimalToAtomic(balance, decimals));
    const reserveAtomic = reserve && isPositiveDecimal(reserve)
      ? BigInt(decimalToAtomic(reserve, decimals)) : 0n;
    const atomic = (balanceAtomic > reserveAtomic ? balanceAtomic - reserveAtomic : 0n) / BigInt(divisor);
    const padded = atomic.toString().padStart(decimals + 1, '0');
    if (decimals === 0) return padded;
    const whole = padded.slice(0, -decimals);
    const fraction = padded.slice(-decimals).replace(/0+$/, '');
    return fraction ? `${whole}.${fraction}` : whole;
  } catch {
    return null;
  }
}

/** Native SOL shortcuts are unsafe until the exact fee/rent reserve is known. */
export function canUseMeteoraBalanceShortcut(input: {
  isNative: boolean;
  isCreating: boolean;
  nativeReserve: string | null;
  nativeBalance: string | null;
}): boolean {
  return !input.isNative || !input.isCreating
    || (input.nativeReserve !== null && input.nativeBalance !== null);
}

export function exceedsBalance(
  amount: string,
  balance: string | null | undefined,
  estimated = false,
  reserve = '0',
): boolean {
  let required = amount;
  try {
    if (isPositiveDecimal(amount) && isPositiveDecimal(reserve)) {
      const [whole, fraction = ''] = amount.split('.');
      const [reserveWhole, reserveFraction = ''] = reserve.split('.');
      const precision = Math.max(fraction.length, reserveFraction.length);
      const atomic = BigInt(`${whole}${fraction.padEnd(precision, '0')}`)
        + BigInt(`${reserveWhole}${reserveFraction.padEnd(precision, '0')}`);
      required = `${atomic / 10n ** BigInt(precision)}.${(atomic % 10n ** BigInt(precision)).toString().padStart(precision, '0')}`.replace(/\.0+$/, '');
    }
  } catch { return false; }
  return isPositiveDecimal(amount)
    && !!balance
    && /^\d+(?:\.\d+)?$/.test(balance)
    // A pool-price estimate cannot prove a deficit against a nonzero balance:
    // the live strategy/bin quote may require a different token ratio.
    && (!estimated || !/[1-9]/.test(balance))
    && compareDecimalStrings(required, balance) > 0;
}

/**
 * The native top-up the cost banner asks for (#1149): the typed or worked-out
 * native amount plus the set-aside over the wallet balance, or null when the
 * wallet can fund it. Unlike exceedsBalance this follows the banner contract —
 * a computed Auto-Fill amount counts even against a nonzero balance, because
 * the banner says what to add rather than which token failed.
 */
export function meteoraNativeShortfall(
  amount: string | null | undefined,
  balance: string | null | undefined,
  reserve: string | null | undefined,
): string | null {
  const plain = (value: string | null | undefined): string =>
    value && /^\d+(?:\.\d+)?$/.test(value) ? value : '0';
  if (!balance || !/^\d+(?:\.\d+)?$/.test(balance)) return null;
  const amountPlain = plain(amount);
  const reservePlain = plain(reserve);
  if (amountPlain === '0' && reservePlain === '0') return null;
  try {
    const parts = [amountPlain, reservePlain, balance].map((value) => value.split('.'));
    const precision = Math.max(...parts.map(([_, fraction]) => (fraction ?? '').length));
    const atomic = (value: string[]) => BigInt(`${value[0]}${(value[1] ?? '').padEnd(precision, '0')}`);
    const over = atomic([amountPlain.split('.')[0], amountPlain.split('.')[1] ?? ''])
      + atomic([reservePlain.split('.')[0], reservePlain.split('.')[1] ?? ''])
      - atomic(parts[2]);
    if (over <= 0n) return null;
    if (precision === 0) return over.toString();
    const padded = over.toString().padStart(precision + 1, '0');
    const whole = padded.slice(0, -precision);
    const fraction = padded.slice(-precision).replace(/0+$/, '');
    return fraction ? `${whole}.${fraction}` : whole;
  } catch {
    return null;
  }
}

/** A display inversion never changes the canonical Y-per-X execution draft. */
export function reciprocalPrice(value: string | null): string {
  if (!value || !isPositiveDecimal(value)) return '';
  const [whole, fraction = ''] = value.split('.');
  const precision = Math.max(18, whole.length + 12);
  const denominator = BigInt(`${whole}${fraction}`);
  const quotient = (10n ** BigInt(precision + fraction.length)) / denominator;
  const padded = quotient.toString().padStart(precision + 1, '0');
  const resultWhole = padded.slice(0, -precision);
  const resultFraction = padded.slice(-precision).replace(/0+$/, '');
  return resultFraction ? `${resultWhole}.${resultFraction}` : resultWhole;
}

export function priceDeltaLabel(value: string, currentPrice: string | null): string {
  const price = Number(value);
  const current = Number(currentPrice);
  if (!isPositiveDecimal(value) || !currentPrice || !isPositiveDecimal(currentPrice)
    || !Number.isFinite(price) || !Number.isFinite(current) || current <= 0) return '—';
  const delta = (price / current - 1) * 100;
  return `${delta > 0 ? '+' : ''}${delta.toFixed(2)}%`;
}

/** Keep narrow ranges at their real positions; touch targets do not widen the rail. */
export function rangeHandleGeometry(minPercent: number, maxPercent: number, currentPercent: number) {
  const clamp = (value: number, fallback: number) => Math.max(METEORA_RANGE_VISUAL_MIN_PERCENT,
    Math.min(METEORA_RANGE_VISUAL_MAX_PERCENT, Number.isFinite(value) ? value : fallback));
  const min = clamp(minPercent, METEORA_RANGE_VISUAL_MIN_PERCENT);
  return {
    minPercent: min,
    maxPercent: Math.max(min, clamp(maxPercent, METEORA_RANGE_VISUAL_MAX_PERCENT)),
    currentPercent: clamp(currentPercent, 50),
  };
}

export function rangeChartGeometry(minPrice: string, maxPrice: string, currentPrice: string, binStep: number) {
  const step = Math.log(1 + Math.max(1, binStep) / 10_000);
  const minBin = Math.log(Number(minPrice) / Number(currentPrice)) / step;
  const maxBin = Math.log(Number(maxPrice) / Number(currentPrice)) / step;
  if (!isPositiveDecimal(minPrice) || !isPositiveDecimal(maxPrice)
    || !isPositiveDecimal(currentPrice) || !Number.isFinite(minBin) || !Number.isFinite(maxBin)
    || minBin >= maxBin) return null;
  // Fit the selected executable range. One extra bin on each side keeps an
  // endpoint handle and the active marker visible without reserving an empty
  // centered half for a one-sided position.
  const domainMin = Math.floor(minBin) - 1;
  const domainMax = Math.ceil(maxBin) + 1;
  const binSpan = domainMax - domainMin;
  const percent = (bin: number) => 3 + ((bin - domainMin) / binSpan) * 94;
  return {
    minPercent: percent(minBin),
    maxPercent: percent(maxBin),
    currentPercent: percent(0),
    binSpan,
    domainMinBin: domainMin,
    domainMaxBin: domainMax,
    axisMinPrice: movePriceByBins(currentPrice, binStep, domainMin),
    axisMaxPrice: movePriceByBins(currentPrice, binStep, domainMax),
  };
}

export function tokenQuoteLabel(
  amount: string,
  currentPrice: string | null,
  side: 'x' | 'y',
  otherSymbol: string,
): string | undefined {
  if (!isPositiveDecimal(amount) || !currentPrice || !isPositiveDecimal(currentPrice)) {
    return undefined;
  }
  const equivalent = side === 'x'
    ? Number(amount) * Number(currentPrice)
    : Number(amount) / Number(currentPrice);
  if (!Number.isFinite(equivalent) || equivalent <= 0) return undefined;
  return `≈ ${formatPoolPrice(String(equivalent), 6)} ${otherSymbol}`;
}

/** Typing on either side makes that token the Auto-Fill input. */
export function tokenAmountPatch(
  draft: MeteoraPositionDraft,
  side: 'x' | 'y',
  value: string,
): Partial<MeteoraPositionDraft> {
  const otherAmount = side === 'x' ? draft.amountY : draft.amountX;
  if (draft.autoFill && isEmptyTokenAmount(value) && isPositiveDecimal(otherAmount)) {
    return side === 'x' ? { amountX: '', amountY: otherAmount } : { amountY: '', amountX: otherAmount };
  }
  if (side === 'x') return { amountX: value, ...(draft.autoFill ? { amountY: '' } : {}) };
  return { amountY: value, ...(draft.autoFill ? { amountX: '' } : {}) };
}

/**
 * Toggling Auto-Fill does not discard entered amounts. Disabling may materialize
 * a live quote only into a side that was still empty while Auto-Fill was on.
 */
export function autoFillPatch(
  draft: MeteoraPositionDraft,
  enabled: boolean,
  quote: Partial<MeteoraAutoFillAmounts> = {},
): Partial<MeteoraPositionDraft> {
  if (enabled) {
    return {
      autoFill: true,
      amountX: draft.amountX,
      amountY: draft.amountY,
    };
  }
  return {
    autoFill: false,
    amountX: isEmptyTokenAmount(draft.amountX) ? quote.amountX ?? draft.amountX : draft.amountX,
    amountY: isEmptyTokenAmount(draft.amountY) ? quote.amountY ?? draft.amountY : draft.amountY,
  };
}

export interface MeteoraChartBinViewport {
  minBinId: number;
  maxBinId: number;
}

/** The SDK deliberately bounds read-only bin windows to avoid RPC storms. */
export const METEORA_POOL_LIQUIDITY_MAX_BINS = 128;

/** Keep the active bin centered and both presets on the same scale. A
 * distant one-sided selection still gets a bounded, translated viewport. */
export function centeredBinViewport(selected: MeteoraChartBinViewport, activeBinId: number) {
  const radius = Math.max(44, activeBinId - selected.minBinId + 5, selected.maxBinId - activeBinId + 5);
  return Number.isSafeInteger(radius) && radius * 2 + 1 <= METEORA_POOL_LIQUIDITY_MAX_BINS
    ? { minBinId: activeBinId - radius, maxBinId: activeBinId + radius }
    : null;
}

/**
 * Read the full retained viewport, not only the selected range. Otherwise
 * margin bins displayed by the lower histogram would be invented as zero.
 */
export function getMeteoraPoolLiquidityViewport(
  selected: MeteoraChartBinViewport | null,
  retainedViewport: MeteoraChartBinViewport | null,
): MeteoraChartBinViewport | null {
  if (!selected) return null;
  const viewport = retainedViewport ?? nextMeteoraChartBinViewport(selected);
  if (!viewport || !Number.isInteger(viewport.minBinId) || !Number.isInteger(viewport.maxBinId)
    || viewport.minBinId > viewport.maxBinId
    || viewport.maxBinId - viewport.minBinId + 1 > METEORA_POOL_LIQUIDITY_MAX_BINS) return null;
  return viewport;
}

/** A preview is executable only against the exact active SDK state it quoted. */
export function getMeteoraPoolStateSnapshotKey(
  state: Pick<MeteoraExecutionPoolState, 'poolAddress' | 'activeBinId' | 'activePrice'> | null | undefined,
): string | null {
  if (!state || !state.poolAddress || !Number.isInteger(state.activeBinId) || !isPositiveDecimal(state.activePrice)) return null;
  return `${state.poolAddress}:${state.activeBinId}:${state.activePrice}`;
}

/**
 * Retain a small visual margin while a gesture moves a selected bin window.
 * The viewport moves only once an edge leaves it, so the white range grip
 * visibly translates instead of being recentered after every bin step.
 */
export function nextMeteoraChartBinViewport(
  selected: MeteoraChartBinViewport,
  previous: MeteoraChartBinViewport | null = null,
  marginBins = 3,
): MeteoraChartBinViewport | null {
  if (!Number.isInteger(selected.minBinId) || !Number.isInteger(selected.maxBinId)
    || selected.minBinId > selected.maxBinId || !Number.isInteger(marginBins) || marginBins < 0) return null;
  // Editing one price edge can temporarily create an oversized window. Once
  // the range is compact again, discard that unreadable viewport rather than
  // retaining it and permanently exceeding the SDK's liquidity-read cap.
  if (previous && previous.maxBinId - previous.minBinId + 1 > METEORA_POOL_LIQUIDITY_MAX_BINS) previous = null;
  if (previous && Number.isInteger(previous.minBinId) && Number.isInteger(previous.maxBinId)
    && previous.minBinId <= selected.minBinId && previous.maxBinId >= selected.maxBinId) {
    return previous;
  }
  const selectedWidth = selected.maxBinId - selected.minBinId + 1;
  const previousWidth = previous && Number.isInteger(previous.minBinId) && Number.isInteger(previous.maxBinId)
    ? previous.maxBinId - previous.minBinId + 1 : 0;
  const width = Math.max(selectedWidth + marginBins * 2, previousWidth);
  if (!previous || previous.minBinId > selected.minBinId) {
    return { minBinId: selected.minBinId - marginBins, maxBinId: selected.minBinId - marginBins + width - 1 };
  }
  return { maxBinId: selected.maxBinId + marginBins, minBinId: selected.maxBinId + marginBins - width + 1 };
}

/** Maps canonical bin ids to the displayed price orientation without rounding prices. */
export function rangeChartBinGeometry({
  activeBinId,
  minBinId,
  maxBinId,
  viewport,
  inverted = false,
}: {
  activeBinId: number;
  minBinId: number;
  maxBinId: number;
  viewport: MeteoraChartBinViewport;
  inverted?: boolean;
}) {
  if (![activeBinId, minBinId, maxBinId, viewport.minBinId, viewport.maxBinId].every(Number.isInteger)
    || minBinId > maxBinId || viewport.minBinId >= viewport.maxBinId) return null;
  const span = viewport.maxBinId - viewport.minBinId;
  const percent = (binId: number) => 3 + (((inverted ? viewport.maxBinId - binId : binId - viewport.minBinId) / span) * 94);
  return {
    minPercent: percent(inverted ? maxBinId : minBinId),
    maxPercent: percent(inverted ? minBinId : maxBinId),
    currentPercent: percent(activeBinId),
    binSpan: span,
    domainMinBin: viewport.minBinId,
    domainMaxBin: viewport.maxBinId,
  };
}
