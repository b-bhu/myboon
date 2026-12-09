/**
 * Meteora pool detail state machine (#1126).
 *
 * Pure, no React Native imports. Decides which state the pool detail screen
 * shows — the mock frames `Pool detail > loading` and `Pool detail > could
 * not load` (both variants) in docs/design/meteora.mock.html (commit
 * 6c55825c) — and computes the age text the could-not-load strip carries.
 *
 * The decision only needs two inputs: whether the last successful read's
 * pool data is on screen, and which failure the latest read ended with.
 * `loading-first-time` means no data and no failed read — the very first
 * read still has to land, so the screen shows skeletons. A refocus re-read
 * keeps the earlier data on screen (`loaded`), and a failed refresh dims it
 * under the strip (`could-not-load-with-data`).
 */

import { MeteoraClientError } from '@myboon/shared/meteora';

/**
 * The pool detail screen's five states (the issue's behavior contract):
 * the first-load skeletons, the could-not-load message without earlier
 * data, the could-not-load strip over dimmed earlier data, the
 * not-available notice, and the loaded screen.
 */
export type MeteoraPoolDetailState =
  | 'loading-first-time'
  | 'could-not-load-no-data'
  | 'could-not-load-with-data'
  | 'not-available'
  | 'loaded';

/**
 * Why a pool read failed: the pool does not exist or is not approved (a
 * fixed "This pool is not available" notice, no Retry) — or it just failed
 * to load (Retry, per the could-not-load states).
 */
export type MeteoraPoolFailureKind = 'not-available' | 'load-failed';

/**
 * Classify a failed pool read. Not-approved pools, missing pools (an
 * upstream 404) and invalid pool addresses can never succeed however often
 * the user retries, so they get no Retry button; everything else is a load
 * failure the user can retry.
 */
export function getMeteoraPoolFailureKind(error: unknown): MeteoraPoolFailureKind {
  if (error instanceof MeteoraClientError) {
    if (error.code === 'POOL_NOT_APPROVED' || error.code === 'INVALID_ARGUMENT' || error.code === 'INVALID_ADDRESS') {
      return 'not-available';
    }
    if (error.code === 'UPSTREAM_RESPONSE_INVALID' && error.status === 404) {
      return 'not-available';
    }
  }
  return 'load-failed';
}

/**
 * Which state the pool detail screen shows. The screen reads this once per
 * render and branches every region (skeletons, strip, notice, bar) on it.
 */
export function getMeteoraPoolDetailState(input: {
  /** The last successful read's pool detail is on screen. */
  hasPoolData: boolean;
  /**
   * Which failure the latest read ended with; null when nothing has failed
   * (first load still in flight, or the screen is loaded).
   */
  failureKind: MeteoraPoolFailureKind | null;
}): MeteoraPoolDetailState {
  if (input.failureKind === 'not-available') return 'not-available';
  if (input.failureKind === 'load-failed') {
    return input.hasPoolData ? 'could-not-load-with-data' : 'could-not-load-no-data';
  }
  return input.hasPoolData ? 'loaded' : 'loading-first-time';
}

/**
 * The could-not-load strip's age text: "N min ago", in seconds while the
 * data is under a minute old ("45s ago", "2 min ago" in the mock frame).
 */
export function getMeteoraPoolDataAgeText(nowMs: number, fetchedAtMs: number): string {
  const seconds = Math.max(0, Math.floor((nowMs - fetchedAtMs) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.floor(seconds / 60)} min ago`;
}
