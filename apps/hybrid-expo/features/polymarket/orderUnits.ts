// The SDK settles both assets in millionths. Keep products at full precision
// until the order-specific rounding boundary, including sub-cent price ticks.
export const UNIT = 1_000_000n;
export const CENT = UNIT / 100n;

export function units(value: number | null | undefined): bigint | null {
  if (value == null || value < 0) return null;
  const scaled = Math.round(value * Number(UNIT));
  if (!Number.isSafeInteger(scaled) || scaled / Number(UNIT) !== value) return null;
  return BigInt(scaled);
}

export function numberOf(value: bigint): number {
  return Number(value) / Number(UNIT);
}

export function floorTo(value: bigint, step: bigint) {
  return (value / step) * step;
}

export function ceilDiv(value: bigint, divisor: bigint) {
  return (value + divisor - 1n) / divisor;
}

// Input precision is two decimals. For a market buy only, shares are the
// requested asset, whose precision is two plus the tick's decimal places.
export function marketShareStep(tick: bigint): bigint | null {
  switch (tick) {
    case 100_000n: return 1000n;
    case 10_000n: return 100n;
    case 5_000n:
    case 1_000n: return 10n;
    case 2_500n:
    case 100n: return 1n;
    default: return null;
  }
}
