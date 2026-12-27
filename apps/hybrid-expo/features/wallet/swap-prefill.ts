import type { SwapToken } from '@/features/swap/swap.types';
import { USDC } from './asset-ownership';
import { USDT } from './token-price';

export function isSwapStablecoin(token: SwapToken) {
  return (
    token.address === USDC ||
    token.address === USDT ||
    (token.verified === true && ['USDT', 'USDC', 'PYUSD'].includes(token.symbol))
  );
}

// #906: puts a Spot token in the Swap pay card using only the controller's
// public API (the hook only loads the token for requestedMint in Swap mode).
export type SwapPrefillStep = 'open-picker' | 'select' | null;

/** A prefill is a one-shot handoff; a new object represents a new handoff even for the same mint. */
export function isSwapPrefillPending(prefill: object | null, consumed: object | null): boolean {
  return prefill !== null && prefill !== consumed;
}

export function nextSwapPrefillStep(input: {
  prefillMint: string | null;
  loadedMint: string | null;
  payMint: string;
  phase: string;
  pickerSide: 'input' | 'output';
}): SwapPrefillStep {
  const { prefillMint, loadedMint, payMint, phase, pickerSide } = input;
  if (!prefillMint || loadedMint !== prefillMint || payMint === prefillMint) return null;
  if (phase === 'picker') return pickerSide === 'input' ? 'select' : null;
  return phase === 'compose' ? 'open-picker' : null;
}
