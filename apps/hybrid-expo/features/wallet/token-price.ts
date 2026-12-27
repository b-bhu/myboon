import { USDC } from './asset-ownership';

const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';

export { USDT };

// Expand the existing shortest round-trip decimal, without rounding the close again.
function decimal(price: number) {
  const [mantissa, exponent] = String(price).split('e');
  if (!exponent) return mantissa;
  const digits = mantissa.replace('.', '');
  const point = 1 + Number(exponent);
  if (point <= 0) return '0.' + '0'.repeat(-point) + digits;
  if (point >= digits.length) return digits.padEnd(point, '0');
  return digits.slice(0, point) + '.' + digits.slice(point);
}

export function tokenPrice(mint: string, price: number, full = false) {
  if (full) return '$' + decimal(price);
  if (mint === USDC || mint === USDT) return '$' + price.toFixed(5);
  if (price >= 0.01) return '$' + price.toLocaleString('en-US', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
  if (price > 0 && price < 1e-8) return '<$0.00000001';
  return '$' + price.toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
}
