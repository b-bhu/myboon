import type { MeteoraOhlcvCandle, MeteoraPoolDetail, MeteoraVolumeBucket } from '@myboon/shared/meteora';
import type { PoolDepth } from './meteora.pool-depth';
import { normalizeMarketCandles } from '@/features/charts/market-chart.normalization';
import type { MarketCandle } from '@/features/charts/market-chart.types';

export function dailyBars(rows: MeteoraVolumeBucket[], metric: 'Fees' | 'Volume') {
  const values = rows.map(row => {
    const value = metric === 'Fees' ? row.feesUsd : row.volumeUsd;
    return value?.trim() && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
  });
  const known = values.filter((value): value is number => value !== null);
  const peak = Math.max(...known, 0);
  const total = known.length === 24 && values.length === 24 ? known.reduce((a, b) => a + b, 0) : null;
  return {
    heights: values.map(value => value == null ? null : peak ? value / peak : 0),
    values, focus: values.indexOf(peak), observed: known.length, total, peak,
  };
}

/** Values use each bin's price. Reversing the axes also changes the quote unit. */
export function depthBars(depth: PoolDepth, pool: Pick<MeteoraPoolDetail, 'tokenX' | 'tokenY'>, inverted: boolean) {
  const { tokenX, tokenY } = pool;
  if (![tokenX.decimals, tokenY.decimals].every(d => Number.isInteger(d) && d >= 0 && d <= 255)) return null;
  const ordered = inverted ? [...depth.bins].reverse() : depth.bins;
  const focus = ordered.findIndex(b => b.binId === depth.activeBinId);
  if (focus < 0) return null;
  const prices = ordered.map(bin => inverted ? 1 / Number(bin.price) : Number(bin.price));
  if (prices.some(p => !Number.isFinite(p) || p <= 0)) return null;
  const values = ordered.map((bin, i) => {
    if (!/^\d+$/.test(bin.xAtomic) || !/^\d+$/.test(bin.yAtomic)) return null;
    const x = Number(bin.xAtomic) / 10 ** tokenX.decimals;
    const y = Number(bin.yAtomic) / 10 ** tokenY.decimals;
    const value = inverted ? y * prices[i] + x : x * prices[i] + y;
    return Number.isFinite(value) ? value : null;
  });
  if (values[focus] == null) return null;
  const peak = Math.max(...values.map(v => v ?? 0));
  return {
    focus, prices, values,
    heights: values.map(v => v == null ? null : peak > 0 ? v / peak : 0),
    base: inverted ? tokenY.symbol : tokenX.symbol,
    quote: inverted ? tokenX.symbol : tokenY.symbol,
  };
}

export function plotIndex(x: number, width: number, count: number) {
  return Math.max(0, Math.min(count - 1, Math.floor(x / width * count)));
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
