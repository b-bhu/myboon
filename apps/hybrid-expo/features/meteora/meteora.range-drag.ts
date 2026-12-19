import { METEORA_BETA_MAX_POSITION_BINS } from '@myboon/shared/meteora';
import {
  movePriceByBins,
  validateRange,
  type MeteoraPositionDraft,
} from './meteora.form';

/** Shift the selected window without changing either entered token amount. */
export function rangeShiftPatch(
  draft: MeteoraPositionDraft,
  binStep: number,
  deltaBins: number,
): Partial<MeteoraPositionDraft> {
  if (!Number.isSafeInteger(binStep) || binStep < 1
    || !Number.isSafeInteger(deltaBins) || deltaBins === 0
    || validateRange(draft.requestedMinPrice, draft.requestedMaxPrice, true)) return {};
  const min = movePriceByBins(draft.requestedMinPrice, binStep, deltaBins);
  const max = movePriceByBins(draft.requestedMaxPrice, binStep, deltaBins);
  if (validateRange(min, max, true)) return {};
  return { preset: 'manual', requestedMinPrice: min, requestedMaxPrice: max };
}

/** Use the gesture's starting scale and only count steps actually accepted. */
export function rangeDragDelta(
  horizontalPixels: number,
  trackWidth: number,
  binSpan: number,
  appliedBins: number,
): number {
  if (![horizontalPixels, trackWidth, binSpan, appliedBins].every(Number.isFinite)
    || trackWidth <= 0 || binSpan <= 0) return 0;
  return Math.round(horizontalPixels / (trackWidth * 0.94) * binSpan) - appliedBins;
}

export type RangeDragTarget = 'min' | 'max' | 'center';
export interface RangeDragLimits {
  minBinId: number;
  maxBinId: number;
  protocolMinBinId?: number;
  protocolMaxBinId?: number;
  inverted: boolean;
}

export interface RangeDragStart {
  target: RangeDragTarget;
  minPercent: number;
  maxPercent: number;
  currentPercent: number;
  binSpan: number;
  trackWidth: number;
  limits?: RangeDragLimits;
}

/** All motion is measured from the start, so reversing an overshoot at
 * either limit restores the original selection without accumulating error. */
export function projectRangeDrag(start: RangeDragStart, dx: number) {
  const { target, binSpan, limits, trackWidth } = start;
  const requested = rangeDragDelta(dx, trackWidth, binSpan, 0);
  const left = (start.minPercent - 3) * binSpan / 94;
  const span = limits ? limits.maxBinId - limits.minBinId
    : Math.round((start.maxPercent - start.minPercent) * binSpan / 94);
  const rightRoom = limits ? (limits.protocolMaxBinId ?? Infinity) - limits.maxBinId : Infinity;
  const leftRoom = limits ? limits.minBinId - (limits.protocolMinBinId ?? -Infinity) : Infinity;
  const minShift = -(limits?.inverted ? rightRoom : leftRoom);
  const maxShift = limits?.inverted ? leftRoom : rightRoom;
  const growth = Math.max(0, METEORA_BETA_MAX_POSITION_BINS - 1 - span);
  const shrink = Math.max(0, span - 1);
  const lower = target === 'max' ? -shrink : target === 'min' ? Math.max(minShift, -growth) : minShift;
  const upper = target === 'min' ? shrink : target === 'max' ? Math.min(maxShift, growth) : maxShift;
  const delta = Math.min(Math.max(0, upper), Math.max(Math.min(0, lower), requested));
  const min = left + (target === 'max' ? 0 : delta);
  const max = left + span + (target === 'min' ? 0 : delta);
  // Only pan when a handle reaches the edge. Newly exposed pool bins are
  // unknown until release, so the existing histogram moves without filling them.
  const visibleSpan = Math.max(binSpan, max - min, 1);
  const offset = Math.min(0, min) + Math.max(0, max - visibleSpan);
  const percent = (bin: number) => 3 + (bin - offset) * 94 / visibleSpan;
  return {
    delta,
    minPercent: percent(min),
    maxPercent: percent(max),
    currentPercent: percent((start.currentPercent - 3) * binSpan / 94),
    poolLeft: percent(-0.5),
    poolRight: 100 - percent(binSpan + 0.5),
    binCount: Math.round(max - min) + 1,
    binSpan: visibleSpan,
  };
}

/** Shift only the touch regions outward. Keep the visual grips at the
 * selected prices, including when a narrow range brings them together. */
export function rangeHitAreas(distance: number) {
  const centerWidth = distance > 52 ? Math.max(28, distance - 44) : 0;
  const edgeOffset = Math.max(0, (44 + centerWidth - distance) / 2);
  return { centerWidth, edgeOffset };
}
