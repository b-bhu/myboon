/** Exact amount helpers shared by Move's typed input and percentage slider. */
export function spendableAtomic(balanceAtomic: string | null, reserveAtomic = '0'): string | null {
  if (balanceAtomic === null || !/^\d+$/.test(balanceAtomic) || !/^\d+$/.test(reserveAtomic)) return null;
  const balance = BigInt(balanceAtomic);
  const reserve = BigInt(reserveAtomic);
  return (balance > reserve ? balance - reserve : 0n).toString();
}

/** Converts a finite UI balance to atomic units without rounding spendable funds up. */
export function uiAmountToAtomicFloor(value: number, decimals: number): string | null {
  if (!Number.isFinite(value) || value < 0 || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) return null;
  if (value === 0) return '0';
  const text = String(value);
  if (/[eE]/.test(text)) return value < 10 ** -decimals ? '0' : null;
  const [whole = '0', fraction = ''] = text.split('.');
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(fraction)) return null;
  const scale = 10n ** BigInt(decimals);
  const fractional = (fraction.slice(0, decimals).padEnd(decimals, '0') || '0');
  return (BigInt(whole) * scale + BigInt(fractional)).toString();
}

export function amountAtPercent(balanceAtomic: string | null, percent: number): string | null {
  if (balanceAtomic === null || !/^\d+$/.test(balanceAtomic) || !Number.isFinite(percent)) return null;
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return ((BigInt(balanceAtomic) * BigInt(clamped)) / 100n).toString();
}

export function percentOfAvailable(amountAtomic: string | null, balanceAtomic: string | null): number {
  if (
    amountAtomic === null || balanceAtomic === null || !/^\d+$/.test(amountAtomic) || !/^\d+$/.test(balanceAtomic) ||
    BigInt(balanceAtomic) === 0n
  ) return 0;
  const amount = BigInt(amountAtomic);
  const balance = BigInt(balanceAtomic);
  const scaled = (amount * 100n + balance / 2n) / balance;
  return Number(scaled > 100n ? 100n : scaled);
}

export function amountIsSpendable(amountAtomic: string | null, availableAtomic: string | null): boolean {
  return amountAtomic !== null && availableAtomic !== null && /^\d+$/.test(amountAtomic) && /^\d+$/.test(availableAtomic) &&
    BigInt(amountAtomic) > 0n && BigInt(amountAtomic) <= BigInt(availableAtomic);
}

/** Claims a single controller completion only while the exact intent is live. */
export function claimMoveIntent(intent: string, currentIntent: string, completedIntent: string | null): boolean {
  return intent === currentIntent && intent !== completedIntent;
}
