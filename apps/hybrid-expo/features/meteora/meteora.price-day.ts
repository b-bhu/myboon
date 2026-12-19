import type { MeteoraOhlcvSeries } from '@myboon/shared/meteora';
import { adaptMeteoraCandles } from './meteora.chart-adapter';

export const HOUR_MS = 3_600_000;

/** The hourly bars are indexed by start. Exclude the open hour and never
 * substitute an older bar for a missing hour within the window. */
export function poolPriceDay(
  series: MeteoraOhlcvSeries | undefined,
  current: number | null,
  inverted: boolean,
  hourStart: number,
) {
  if (!series || (series.timeframe && series.timeframe !== '1h')) return null;
  const { candles, duplicateTimes } = adaptMeteoraCandles(series.candles, inverted);
  const start = hourStart - 24 * HOUR_MS;
  const within = (time: number) => time >= start && time < hourStart;
  const bars = candles.filter(bar => within(bar.timeMs));
  if (duplicateTimes.some(within) || bars.length !== 24 ||
      bars.some((bar, i) => bar.timeMs !== start + i * HOUR_MS)) return null;

  const low = Math.min(...bars.map(bar => bar.low));
  const high = Math.max(...bars.map(bar => bar.high));
  const price = current && current > 0 ? (inverted ? 1 / current : current) : NaN;
  const change = (price / bars[0].open - 1) * 100;
  const marker = !Number.isFinite(price) ? null : high === low
    ? (price === low ? 0.5 : price > high ? 1 : 0)
    : Math.max(0, Math.min(1, (price - low) / (high - low)));
  return { low, high, marker, change: Number.isFinite(change) ? change : null };
}

export function quotePrice(value: number | null, quoteLabel: string) {
  if (!value || !Number.isFinite(value) || value < 0) return '—';
  const quote = quoteLabel.split('/')[0].trim();
  const dollars = /^(USD|USDC|USDT|PYUSD|USDG)$/i.test(quote);
  const text = value >= 1
    ? value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: dollars ? 2 : 4 })
    : value < 0.0001 ? value.toExponential(3) : value.toPrecision(4);
  return dollars ? '$' + text : text;
}
