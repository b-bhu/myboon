/**
 * Spot app view — the pure token-row mapping (issue #844, design wallet.html
 * frame "8. App view > Spot · token list").
 *
 * Reads the `spot` slot of the wallet summary: one row per token above $1
 * (dust hidden), largest first, plus the header figures. Each row also
 * carries the frame's small mono line "{balance} · {price}": the balance in
 * the `fq` quantity format (#955), the price in `formatSpotPrice` (#956);
 * an unknown half drops that half alone, and both unknown draw no line.
 * `valueUsd` of the slot is the chain's total. Plain module, no React:
 * unit-tested with tsx --test (spot-token-list.test.ts).
 */

import { NO_DATA } from '@/lib/format';
import type { WalletSummary } from '@myboon/shared/wallet-summary';
import { usd } from './phoenix-top';

/** Design `tv(t) >= 1`: tokens worth less than this are dust and hidden. */
export const SPOT_DUST_USD = 1;

export interface SpotTokenRow {
  mint: string;
  symbol: string;
  iconUrl: string | null;
  /** The frame's `fq` quantity string — the balance half of `line`; null when the balance is unknown. */
  balance: string | null;
  /**
   * The frame's small mono line under the symbol: "{balance} · {price}"
   * (#955, #956), each half alone when the other is unknown; null when
   * both are unknown (or a summary predates the field).
   */
  line: string | null;
  /** `usd` format, e.g. "$1,250.00". */
  /** A null mark stays visibly unpriced and never becomes a fabricated zero. */
  value: string;
}

export interface SpotTokenList {
  /** "{n} tokens · dust hidden" */
  countLine: string;
  /** The chain's total in `usd` format, or NO_DATA when unknown. */
  total: string;
  rows: SpotTokenRow[];
}

/**
 * The frame's `fq` quantity format (wallet.html frame "8. App view > Spot ·
 * token list"): 1,000 or more gets no decimals and thousands commas ("4,180");
 * 1 up to 1,000 gets up to 2 decimals, always 2 when there is a fraction
 * ("12", "12.50"); under 1 stays the plain number ("0.05").
 */
export function formatSpotQuantity(balance: number): string {
  if (balance >= 1000) return balance.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (balance >= 1) {
    return balance.toLocaleString('en-US', {
      maximumFractionDigits: 2,
      minimumFractionDigits: balance % 1 ? 2 : 0,
    });
  }
  return String(balance);
}

/**
 * The frame's price format: 1 or more is `usd` money — 2 decimals with
 * thousands commas ("$157.42", "$1.00"); under 1 is "$" and the plain
 * number as written ("$0.62", "$0.000025").
 */
export function formatSpotPrice(priceUsd: number): string {
  return priceUsd >= 1 ? usd(priceUsd) : `$${priceUsd}`;
}

/** Null while there is no spot data to show (no summary, or the slot has no tokens answer). */
export function spotTokenList(summary: WalletSummary | null): SpotTokenList | null {
  const slot = summary?.apps.spot;
  if (!slot || !slot.summary) return null;
  const rows = slot.summary.tokens
    .filter((token) => token.valueUsd === null || token.valueUsd >= SPOT_DUST_USD)
    .sort((a, b) => (b.valueUsd ?? -Infinity) - (a.valueUsd ?? -Infinity))
    .map((token) => {
      const balance = token.balance != null ? formatSpotQuantity(token.balance) : null;
      const price = token.priceUsd != null ? formatSpotPrice(token.priceUsd) : null;
      return {
        mint: token.mint,
        symbol: token.symbol ?? token.mint.slice(0, 4),
        iconUrl: token.iconUrl,
        // A summary served before #955 (or an unknown balance) has no
        // balance half; before #956 (or an unknown price), no price half.
        // Both halves unknown (neither field) draws no line.
        balance,
        line: [balance, price].filter(Boolean).join(' · ') || null,
        value: token.valueUsd === null ? 'Unpriced' : usd(token.valueUsd),
      };
    });
  return {
    countLine: `${rows.length} ${rows.length === 1 ? 'token' : 'tokens'} · dust hidden`,
    total: slot.valueUsd === null ? NO_DATA : usd(slot.valueUsd),
    rows,
  };
}
