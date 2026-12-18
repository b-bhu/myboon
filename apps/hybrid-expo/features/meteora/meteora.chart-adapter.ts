import type { MeteoraOhlcvCandle, MeteoraVolumeBucket } from '@myboon/shared/meteora';
import { normalizeMarketCandles } from '@/features/charts/market-chart.normalization';
import type { MarketCandle } from '@/features/charts/market-chart.types';

export function dailyBars(rows: MeteoraVolumeBucket[], metric: 'Fees' | 'Volume') {
  const values = rows.map(row => {
    const value = metric === 'Fees' ? row.feesUsd : row.volumeUsd;
    return value && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
  });
  const known = values.filter((value): value is number => value !== null);
  const peak = Math.max(...known, 0);
  const total = known.length === 24 && values.length === 24 ? known.reduce((a, b) => a + b, 0) : null;
  return {
    heights: values.map(value => value == null ? null : peak ? value / peak : 0),
    observed: known.length, total, peak,
  };
}

export function currentRead<T>(address: string, read?: { pool: string; value: T }) {
  return read?.pool === address ? read.value : undefined;
}

/** Convert Meteora's string OHLCV values into the shared chart contract. */
export function adaptMeteoraCandles(
  candles: readonly MeteoraOhlcvCandle[],
  inverted = false,
) {
  const normalized = normalizeMarketCandles(candles.map((candle): MarketCandle => {
    const open = positivePrice(candle.open);
    const high = positivePrice(candle.high);
    const low = positivePrice(candle.low);
    const close = positivePrice(candle.close);
    return {
      timeMs: Math.abs(candle.timestamp) < 100_000_000_000
        ? candle.timestamp * 1000
        : candle.timestamp,
      open: inverted ? 1 / open : open,
      // Reciprocating the quote reverses the high and low prices.
      high: inverted ? 1 / low : high,
      low: inverted ? 1 / high : low,
      close: inverted ? 1 / close : close,
      volume: Number(candle.volume),
    };
  }));

  return {
    candles: normalized.candles,
    rejectedRows: normalized.issues.length,
    duplicateTimes: normalized.duplicateTimes,
  };
}

function positivePrice(value: string): number {
  const price = Number(value);
  return Number.isFinite(price) && price > 0 ? price : Number.NaN;
}
