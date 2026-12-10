/**
 * The Meteora pool detail sticky bar's optional line and caption (#1164).
 *
 * `barLine` decides the small dim line above the bar's Create position
 * button from the pool screen's own state — the cost estimate the screen
 * already fetches for the #1149 cost banner (A = "Total native required",
 * B = the banner's refundable sum), so a new request is never made:
 *
 * - loaded, wallet ready, create mode, estimate priced →
 *   "Needs about {A} {NATIVE}, {B} comes back when you close."
 * - estimate still loading (in flight or not keyed yet) → `lineLoading`, a
 *   skeleton bar that sits in the line's place; the button is unaffected
 * - estimate failed or unknown → nothing; the button still works
 * - the pool loading for the first time → `lineLoading` (the button stays
 *   disabled as before)
 * - the pool could not load (or is not available) with data on screen →
 *   "Refresh the pool to continue." The could-not-load state with no data
 *   at all renders no bar, so it gains nothing.
 * - add mode or no wallet → nothing (the connect bar's reason stays as is).
 *
 * `updatedCaption` is the refresh caption shown under the button while a
 * refresh runs: "Updated {age} ago", the age counting from the pool's last
 * good load ("{n}s" under a minute, "{m}m" after).
 */

import type { MeteoraFreshness } from '@myboon/shared/meteora';

import type { MeteoraPoolDetailState } from '@/features/meteora/meteora.pool-state';

/** The line copy under the could-not-load / not-available bar (#1164). */
export const METEORA_BAR_REFRESH_PROMPT = 'Refresh the pool to continue.';

export interface MeteoraBarLineInput {
  /** Which state the pool detail screen is in. */
  poolDetailState: MeteoraPoolDetailState;
  /** The bar's wallet branch is connected (`walletReady`). */
  connected: boolean;
  /** Create mode — false in add mode, where no line is shown. */
  createMode: boolean;
  /** A: the cost banner's "Total native required", null when unpriced. */
  nativeReserve: string | null;
  /** B: the banner's refundable cost rows, already summed. */
  refundableSum: string;
  /** The estimate read is in flight or will start shortly. */
  estimateLoading: boolean;
  /** The estimate read failed or could not price the transaction. */
  estimateFailed: boolean;
  /** The native token's display symbol ("SOL"); the reserve is always native. */
  nativeSymbol: string;
}

/**
 * The bar vm's optional line fields. All unset for every non-Meteora bar
 * and for the states above that gain nothing, so the bar renders exactly
 * as before.
 */
export interface MeteoraBarLine {
  line?: string;
  lineLoading?: boolean;
}

export function barLine(input: MeteoraBarLineInput): MeteoraBarLine {
  // The pool's own states come first: the bar button is disabled and the
  // line says why — a skeleton during the first load, the refresh prompt
  // once data is on screen (or the pool is not available). The
  // could-not-load state with no data at all shows no bar, so it gains
  // nothing.
  if (input.poolDetailState === 'loading-first-time') return { lineLoading: true };
  if (input.poolDetailState === 'could-not-load-with-data' || input.poolDetailState === 'not-available') {
    return { line: METEORA_BAR_REFRESH_PROMPT };
  }
  if (input.poolDetailState === 'could-not-load-no-data') return {};
  // No wallet → the connect bar keeps its reason; add mode → no line.
  if (!input.connected || !input.createMode) return {};
  // Estimate failed/unknown → no line; the button still works.
  if (input.estimateFailed) return {};
  // Estimate loading → the skeleton takes the line's place, button unaffected.
  if (input.estimateLoading) return { lineLoading: true };
  // The estimate priced everything except the native set-aside.
  if (!input.nativeReserve) return {};
  return {
    line: `Needs about ${input.nativeReserve} ${input.nativeSymbol}, ${input.refundableSum} comes back when you close.`,
  };
}

/** The caption's age text: "{n}s" under a minute, "{m}m" after (#1164). */
export function updatedAge(freshness: MeteoraFreshness, nowMs: number): string {
  // The load's served time plus the age the read carried: now − servedAt
  // + ageMs is the age of the data on screen.
  const servedAtMs = Date.parse(freshness.servedAt);
  const durationMs = Number.isFinite(servedAtMs)
    ? Math.max(0, nowMs - servedAtMs + freshness.ageMs)
    : 0;
  const seconds = Math.floor(durationMs / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m`;
}

/**
 * The bar's "Updated {age} ago" caption while a refresh runs; null when
 * no freshness is known (the pool has never loaded).
 */
export function updatedCaption(freshness: MeteoraFreshness | null, nowMs: number): string | null {
  if (!freshness) return null;
  return `Updated ${updatedAge(freshness, nowMs)} ago`;
}

