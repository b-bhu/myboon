import { formatOdds, type OddsFormat } from '../../hooks/oddsFormat';

export function formatPreviewOdds(
  price: number | null | undefined,
  format: OddsFormat,
  precision = 0,
  unavailable = 'Unavailable',
): string {
  if (price == null || !Number.isFinite(price) || price < 0 || price > 1) return unavailable;
  if (format !== 'probability') return formatOdds(price, format);
  const percent = precision === 0 ? Math.round(price * 100) : Number((price * 100).toFixed(precision));
  return percent + '%';
}
