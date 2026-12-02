/**
 * move-no-route — the Move slider's "Route not supported" state (issue #819,
 * mock frame "Route not supported").
 *
 * `useMoveQuote` (#814) answers `route_not_supported` with a plain reason for
 * a pair Relay will not route — launch scope is Solana and Base only (#813),
 * so anything outside it is rejected. The slider is off and says why: the
 * small line is "No route · {chain} not supported yet" ({chain} the From
 * chain's display name), and when a one-tap fix exists the strong line asks
 * for it — "Tap to use {other launch chain}". Tapping hands the fix chain to
 * the From dial: the lists update at once (#813) and the changed route
 * refires the quote (#814, the hook keys on the chain ids).
 *
 * The fix rule (`moveNoRouteFix`): the first launch chain (Solana, then Base)
 * that is neither the destination nor the current From. On a launch token-pair
 * miss (Solana ↔ Base, From already ≠ To) there is no fix — a chain flip is
 * not the answer, the person changes the token. On a same-chain miss it is
 * the other launch chain, and for a rejected source outside the launch scope
 * it is the first launch chain that is not the destination.
 *
 * `{chain}` in the small line is the From chain's display name. Today's fixed
 * route reason (packages/api/src/wallet-move/routes.ts) names both launch
 * chains and never the rejected one, so a non-launch source has no name to
 * read there and the contract's fallback — "This chain" — stands. The reason
 * stays in the copy signature (the answer's reason rides the shared contract)
 * for the day the route sends a structured one.
 */

import type { MovePanelChain } from './move-panel-lists';
import { MOVE_RELAY_CHAIN_IDS, moveChainName } from './move-slider-copy';
import type { MoveSliderCopy } from './move-slider-copy';

/** The launch scope in fix order (#813): Solana first, then Base. */
const LAUNCH_CHAINS: readonly MovePanelChain[] = ['solana', 'base'];

const launchChainId = (chain: MovePanelChain): number => MOVE_RELAY_CHAIN_IDS[chain];

const isLaunchChain = (chainId: number): boolean =>
  LAUNCH_CHAINS.some((chain) => launchChainId(chain) === chainId);

/** The first launch chain that is not this chain id (Solana, then Base). */
const otherLaunchChain = (chainId: number): MovePanelChain | null =>
  LAUNCH_CHAINS.find((chain) => launchChainId(chain) !== chainId) ?? null;

/**
 * The one-tap From fix for a rejected route, or null when no chain change
 * fixes it. Launch ids: Solana `792703809`, Base `8453`.
 */
export function moveNoRouteFix(sourceChainId: number, destinationChainId: number): MovePanelChain | null {
  if (!isLaunchChain(sourceChainId)) {
    // The rejected source is not a launch chain: the first launch chain that
    // is not the destination.
    return otherLaunchChain(destinationChainId);
  }
  if (sourceChainId !== destinationChainId) {
    // From already differs from To: changing the chain is not the fix, the
    // token is. No strong line, and a tap does nothing.
    return null;
  }
  // From === To: the other launch chain is the fix.
  return otherLaunchChain(sourceChainId);
}

/**
 * The no-route slider copy: the small line names the rejected chain, the
 * strong line names the fix chain when `moveNoRouteFix` returns one. Off —
 * swiping never starts on a rejected route — and never a retry: a tap applies
 * the fix (MovePanel), it does not resend the request.
 *
 * `_reason` is unused: see the module note on the fixed route reason.
 */
export function moveNoRouteCopy(
  sourceChainId: number,
  destinationChainId: number,
  _reason: string,
): MoveSliderCopy {
  const fix = moveNoRouteFix(sourceChainId, destinationChainId);
  const chain = isLaunchChain(sourceChainId) ? moveChainName(sourceChainId) : 'This chain';
  return {
    small: `No route · ${chain} not supported yet`,
    strong: fix === null ? '' : `Tap to use ${moveChainName(launchChainId(fix))}`,
    feeSplit: null,
    off: true,
    retryOnTap: false,
  };
}
