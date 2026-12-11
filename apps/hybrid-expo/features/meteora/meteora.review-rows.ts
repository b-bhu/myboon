/**
 * The Create position Review step's rows (#1162): pure text building, tested
 * by meteora.review-rows.test.ts. One line per fact in the mock frame's
 * order — You put in, Range, Shape, the cost rows, then Set aside.
 *
 * The #1150 price quote is never inverted, so there is no inverted reordering
 * here (the old review sheet's `inverted` prop is gone). The Set aside values
 * are the #1149 cost banner's own: A = the effective estimate's nativeReserve
 * (the "Total native required" row's source), B = its refundable sum — both
 * are computed by the caller and never recomputed inside this helper.
 */

import type { MeteoraPoolDetail, MeteoraStrategy } from '@myboon/shared/meteora';

import type { MeteoraPhaseTwoPreview, MeteoraPreviewCost } from './meteora.form';
import { formatMeteoraRangePrice, isPositiveDecimal } from './meteora.form';

export interface MeteoraReviewRow {
  key: string;
  label: string;
  value: string;
  sub?: string;
}

export interface MeteoraReviewRowsInput {
  pool: MeteoraPoolDetail | null;
  preview: MeteoraPhaseTwoPreview | null;
  strategy: MeteoraStrategy;
  amountX: string;
  amountY: string;
  addMode: boolean;
  /** The effective cost list when the caller has a stronger estimate. */
  costs?: readonly MeteoraPreviewCost[];
  /** The total native set-aside (A) as it is displayed, e.g. "0.0439 SOL". */
  setAside?: string | null;
  /** The refundable sum (B), e.g. "0.0419"; empty or zero hides the sub. */
  comesBack?: string | null;
}

const STRATEGY_LABELS: Record<MeteoraStrategy, string> = {
  spot: 'Spot',
  curve: 'Curve',
  bid_ask: 'Bid Ask',
};

/** The cost row the Set aside line now carries; never listed twice. */
const TOTAL_NATIVE_ROW_LABEL = 'Total native required';

const HEADER_ROW_KEYS = new Set(['you-put-in', 'range', 'shape']);

const SET_ASIDE_ROW_KEY = 'set-aside';

/** The effective cost list of the review: the caller's estimate wins. */
export function meteoraReviewCostList(
  costs: readonly MeteoraPreviewCost[] | undefined,
  preview: MeteoraPhaseTwoPreview | null,
): readonly MeteoraPreviewCost[] {
  return costs ?? preview?.costs ?? [];
}

export function reviewRows({
  pool,
  preview,
  strategy,
  amountX,
  amountY,
  addMode,
  costs,
  setAside,
  comesBack,
}: MeteoraReviewRowsInput): MeteoraReviewRow[] {
  const tokenX = pool?.tokenX.symbol ?? 'Token X';
  const tokenY = pool?.tokenY.symbol ?? 'Token Y';
  // Only the tokens actually deposited, as typed, X then Y (the mock's
  // "2.00 USDC" / "0.10 SOL + 6.18 USDC").
  const contributions: string[] = [];
  if (isPositiveDecimal(amountX)) contributions.push(`${amountX} ${tokenX}`);
  if (isPositiveDecimal(amountY)) contributions.push(`${amountY} ${tokenY}`);
  // Add mode adds to an existing Spot position, so the shape is just Spot.
  const shape = addMode ? 'Spot' : STRATEGY_LABELS[strategy];
  const shapeValue = !addMode && preview?.binCount !== undefined
    ? `${shape} · ${preview.binCount} bins`
    : shape;
  const executableMin = preview?.executableMinPrice;
  const executableMax = preview?.executableMaxPrice;
  const rows: MeteoraReviewRow[] = [
    {
      key: 'you-put-in',
      label: 'You put in',
      value: contributions.length ? contributions.join(' + ') : '—',
    },
    {
      key: 'range',
      label: 'Range',
      value: executableMin && executableMax
        ? `${formatMeteoraRangePrice(executableMin)} – ${formatMeteoraRangePrice(executableMax)}`
        : '—',
    },
    { key: 'shape', label: 'Shape', value: shapeValue },
  ];
  // One line per cost row as the app gives it, without the total (the
  // "Set aside" line carries it) and without a green refundable word —
  // the dim words "comes back" stand in.
  for (const cost of meteoraReviewCostList(costs, preview)) {
    if (cost.label === TOTAL_NATIVE_ROW_LABEL) continue;
    rows.push({
      key: `cost-${cost.label}`,
      label: cost.label,
      value: cost.value,
      ...(cost.refundable ? { sub: 'comes back' } : {}),
    });
  }
  if (setAside) {
    rows.push({
      key: SET_ASIDE_ROW_KEY,
      label: 'Set aside',
      value: setAside,
      ...(comesBack ? { sub: `${comesBack} comes back` } : {}),
    });
  }
  return rows;
}

export { HEADER_ROW_KEYS, SET_ASIDE_ROW_KEY };
