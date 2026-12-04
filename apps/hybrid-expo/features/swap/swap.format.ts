/**
 * The one number rule for Swap (docs/specs/wallet-swap-flow.md section 3.3):
 *  - a value of 1 or more shows up to 4 decimals, trailing zeros trimmed;
 *  - a value below 1 shows 4 significant digits, so a small SOL amount never
 *    rounds to 0.0000;
 *  - USD shows 2 decimals, and "< $0.01" below a cent.
 * Numbers are cut, not rounded, so a screen never shows more than the user gets
 * or holds. The Pay field is not formatted: it shows exactly what was typed.
 */

function shape(whole: string, fraction: string): string {
  const integer = whole.replace(/^0+(?=\d)/, '') || '0';
  if (integer !== '0') {
    const decimals = fraction.slice(0, 4).replace(/0+$/, '');
    return decimals ? `${integer}.${decimals}` : integer;
  }
  const lead = fraction.search(/[1-9]/);
  if (lead === -1) return '0';
  return `0.${fraction.slice(0, lead + 4).replace(/0+$/, '')}`;
}

/** An atomic integer string and its token decimals, read exactly (no Number). */
export function formatTokenAtomic(atomic: string | undefined | null, decimals: number): string {
  if (atomic === undefined || atomic === null || !/^\d+$/.test(atomic)) return '—';
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) return '—';
  const value = BigInt(atomic);
  if (decimals === 0) return shape(value.toString(), '');
  const base = 10n ** BigInt(decimals);
  return shape((value / base).toString(), (value % base).toString().padStart(decimals, '0'));
}

/** A plain JS number, for ratios such as the rate. */
export function formatTokenNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0 || value >= 1e21) return '—';
  // 15 significant digits first, so 66.4733 is not read as 66.47329999999999.
  const [mantissa, exponent] = value.toExponential(14).split('e');
  const digits = mantissa.replace('.', '');
  const power = Number(exponent);
  if (power >= 0) return shape(digits.slice(0, power + 1).padEnd(power + 1, '0'), digits.slice(power + 1));
  return shape('0', '0'.repeat(-power - 1) + digits);
}

/** Dollars: "$0.30", and "< $0.01" for a positive amount below a cent. Empty when unknown. */
export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  if (value > 0 && value < 0.01) return '< $0.01';
  const text = Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value < 0 ? '-' : ''}$${text}`;
}
