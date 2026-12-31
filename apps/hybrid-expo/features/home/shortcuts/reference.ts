import type { EarnListing, EarnResult, EarnVenue } from '@myboon/shared/earn';
import type { SwapOrderResponse } from '@/features/swap/swap.types';
import { formatUsdCompact } from '@/lib/format';

export const swapPreview = {
  inputMint: 'So11111111111111111111111111111111111111112',
  outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  amountAtomic: '1000000000',
};

export function quotedUsdc(quote: SwapOrderResponse, now: number) {
  return swapEstimate(quote, now)?.value ?? null;
}

function parseQuoteExpiry(timestamp: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z| ?[+-](?:[01]\d|2[0-3]):?[0-5]\d)?$/i.exec(timestamp);
  if (!match) return NaN;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const calendar = new Date(0);
  calendar.setUTCFullYear(year, month - 1, day);
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day) return NaN;
  return Date.parse(timestamp);
}

export function swapEstimate(quote: SwapOrderResponse, now: number) {
  if (!quote || quote.kind !== 'quote' || quote.transaction !== null || quote.taker !== null ||
    ('signature' in quote && quote.signature != null) ||
    quote.inputMint !== swapPreview.inputMint || quote.outputMint !== swapPreview.outputMint ||
    quote.inAmountAtomic !== swapPreview.amountAtomic || typeof quote.outAmountAtomic !== 'string' ||
    !/^\d+$/.test(quote.outAmountAtomic)) return null;
  if (quote.expiresAt !== null && typeof quote.expiresAt !== 'string') return null;
  const expiresAt = quote.expiresAt === null ? null : parseQuoteExpiry(quote.expiresAt);
  if (expiresAt !== null && !(expiresAt > now)) return null;
  const amount = Number(quote.outAmountAtomic);
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  const value = (amount / 1e6).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) + ' USDC';
  return { value, expiresAt };
}

export function earnMetric(venue: EarnVenue, data: EarnResult) {
  if (!data || data.stale !== false || !Array.isArray(data.items)) return null;
  const matches = data.items.filter((item: EarnListing) => item.venue === venue);
  if (venue === 'kamino') {
    // Kamino can return several USDC reserves, including nearly empty ones.
    // Select the largest by supplied USDC rather than picking a rate by response order.
    const row = matches.flatMap(item => item.venue === 'kamino' && item.asset.address === swapPreview.outputMint
      && Number.isFinite(Number(item.totalSupply)) && Number(item.totalSupply) > 0 ? [item] : [])
      .sort((a, b) => Number(b.totalSupply) - Number(a.totalSupply))[0];
    return row?.venue === 'kamino' && Number.isFinite(row.supplyApy)
      ? (100 * row.supplyApy).toFixed(2) + '%' : null;
  }
  const pair = [swapPreview.inputMint, swapPreview.outputMint];
  const values = matches.flatMap(item => item.venue !== 'kamino' && item.asset.address !== item.quote.address
    && pair.includes(item.asset.address) && pair.includes(item.quote.address)
    && Number.isFinite(item.liquidityUsd) && item.liquidityUsd >= 0 ? [item.liquidityUsd] : []);
  return values.length ? formatUsdCompact(Math.max(...values)) : null;
}
