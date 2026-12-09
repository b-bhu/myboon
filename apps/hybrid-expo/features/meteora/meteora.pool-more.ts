/**
 * Pure pool-detail "More" section logic (#1123): the fee breakdown, the farm
 * row, the two token rows, the windowed turnover, the pool address and the
 * created date for the section behind the fee line's More toggle. Plain
 * module — no React Native, no fetching; unit-tested with tsx --test
 * (meteora.pool-more.test.ts).
 *
 * Mock: frame `Pool detail > more` (docs/design/meteora.mock.html, commit
 * 6c55825c) — one 28px row per fact, 40px rows only where a tap does
 * something, groups are plain labelled rows. Turnover is the chosen window's
 * volume divided by TVL ("0.8×"); "—" when TVL is 0 or unknown. The meteora.ag
 * open link carries nothing but the pool address:
 * `https://www.meteora.ag/dlmm/<pool address>`.
 */

import { NO_DATA } from '@/lib/format';

import type { MeteoraPoolDetail, MeteoraTokenSummary, MeteoraWindow } from '@myboon/shared/meteora';

export interface MeteoraPoolMoreKeyValueRow {
  key: string;
  value: string;
}

export interface MeteoraPoolMoreTokenRow {
  symbol: string;
  verified: boolean;
  /** The full mint address — what a copy puts on the clipboard. */
  fullAddress: string;
  /** The mock's short form ("So11…1112") shown in the row. */
  shortAddress: string;
  /** The pool's reserve of the token (e.g. "32.42K"); "—" when missing. */
  reserveLabel: string;
}

export interface MeteoraPoolMoreModel {
  feeRows: readonly MeteoraPoolMoreKeyValueRow[];
  farmRow: MeteoraPoolMoreKeyValueRow;
  tokenRows: readonly MeteoraPoolMoreTokenRow[];
  turnoverRow: MeteoraPoolMoreKeyValueRow;
  /** The short pool address shown on the Address row. */
  addressShort: string;
  createdValue: string;
  /** The meteora.ag open-in-browser URL, pool address only. */
  explorerUrl: string;
  accessibilityLabel: string;
}

/** Meteora.ag's own DLMM page for one pool; nothing else is appended (#1123). */
export const METEORA_AG_DLMM_BASE_URL = 'https://www.meteora.ag/dlmm/';

/**
 * Meteora's reward-mint sentinel (the SDK's "no reward" address). Pools can
 * carry it on reward_mint_x/y without having a real reward token there.
 */
const NO_REWARD_MINT = '11111111111111111111111111111111';

/**
 * "5rCf1DM8…HAS6"-style short form: four characters, an ellipsis, then
 * `tailChars` more — three for the mock's pool-address row, four for its
 * token rows ("So11…1112"). Too-short values pass through.
 */
export function shortenAddress(address: string, tailChars = 3): string {
  if (tailChars < 1) return address.length <= 4 ? address : `${address.slice(0, 4)}…`;
  return address.length < 8 ? address : `${address.slice(0, 4)}…${address.slice(-tailChars)}`;
}

/**
 * The More section's fee-percent formatter: like @/lib/format's formatFee
 * (trailing zeros trimmed) but to 4 decimals under 0.1%, so the mock frame's
 * tiny dynamic and protocol fees keep their digits instead of reading "0%"
 * ("0.0002%", "0.004%"). "—" when the pool has no such fee.
 */
export function formatPoolFeePct(value: string | null | undefined): string {
  const fee = value === null || value === undefined ? null : Number(value);
  if (fee === null || !Number.isFinite(fee)) return NO_DATA;
  return `${fee.toFixed(fee < 0.1 ? 4 : 2).replace(/0+$/, '').replace(/\.$/, '')}%`;
}

/** Token reserve formatting without a currency glyph ("32.42K", "1.54M"). */
export function compactTokenAmount(value: string | null | undefined): string {
  if (value === null || value === undefined) return NO_DATA;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return NO_DATA;
  const absolute = Math.abs(amount);
  if (absolute >= 1_000_000_000) return `${(amount / 1_000_000_000).toFixed(2)}B`;
  if (absolute >= 1_000_000) return `${(amount / 1_000_000).toFixed(2)}M`;
  if (absolute >= 1_000) return `${(amount / 1_000).toFixed(2)}K`;
  return amount.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/**
 * Turnover for the chosen window: the window's volume divided by TVL
 * ("7.4×"). "—" when TVL is 0 or unknown, or the window has no volume.
 */
export function formatTurnover(volume: string | null, tvl: string | null | undefined): string {
  const volumeUsd = volume === null ? null : Number(volume);
  const tvlUsd = tvl == null ? null : Number(tvl);
  if (volumeUsd === null || !Number.isFinite(volumeUsd)) return NO_DATA;
  if (tvlUsd === null || !Number.isFinite(tvlUsd) || tvlUsd === 0) return NO_DATA;
  return `${(volumeUsd / tvlUsd).toFixed(1)}×`;
}

const MONTHS_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The created row's date (issue example: "Dec 3, 2026"); "—" unusable or absent. */
export function formatCreatedDate(isoDate: string | null): string {
  if (isoDate === null || isoDate === '') return NO_DATA;
  const date = new Date(isoDate);
  const time = date.getTime();
  if (!Number.isFinite(time)) return NO_DATA;
  return `${MONTHS_ABBR[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

/** The reward mints that can show a symbol; the sentinel mint is never one. */
function realRewardMints(pool: MeteoraPoolDetail): string[] {
  return [pool.rewardMintX, pool.rewardMintY].filter(
    (mint): mint is string => !!mint && mint !== NO_REWARD_MINT,
  );
}

/**
 * The Farm row value (#1123): "no farm", or the mock's
 * "12% APR · JUP, MET" — the farm APR and the reward token symbols. A reward
 * mint with no known symbol shows its short address; a reward mint without a
 * symbol source at all shows shortAddress too (the default resolver).
 */
export function meteoraPoolFarmValue(
  pool: MeteoraPoolDetail,
  resolveRewardSymbol: (mint: string) => string | null = () => null,
): string {
  if (!pool.hasFarm) return 'no farm';
  const mints = realRewardMints(pool);
  const symbols: string[] = [];
  const seen = new Set<string>();
  for (const mint of mints) {
    const symbol = resolveRewardSymbol(mint);
    if (symbol && !seen.has(symbol)) {
      seen.add(symbol);
      symbols.push(symbol);
    }
  }
  // With a farm, every reward mint gets named: its symbol when the identity
  // store knows one, its short address when it does not.
  const rewardPart = mints.length > 0
    ? (symbols.length > 0 ? symbols : mints.map((mint) => shortenAddress(mint, 4))).join(', ')
    : null;
  const apr = pool.farmAprPct === null ? null : Number(pool.farmAprPct);
  const aprPart = apr !== null && Number.isFinite(apr) ? `${formatPoolFeePct(pool.farmAprPct)} APR` : null;
  const parts = [aprPart, rewardPart].filter((part): part is string => part !== null);
  // A farm the data cannot describe at all: the fee line's own vocabulary.
  return parts.length > 0 ? parts.join(' · ') : 'farm rewards';
}

function tokenRow(token: MeteoraTokenSummary, amount: string | null): MeteoraPoolMoreTokenRow {
  return {
    symbol: token.symbol,
    verified: token.verified,
    fullAddress: token.address,
    // Token rows carry the mock's four-char tail ("So11…1112").
    shortAddress: shortenAddress(token.address, 4),
    reserveLabel: compactTokenAmount(amount),
  };
}

/**
 * The whole More section's rows (#1123), from fields the pool detail already
 * has plus the new farm APR mapping. `resolveRewardSymbol` is the identity
 * store's symbol lookup; unresolvable mints fall back to short addresses.
 */
export function buildMeteoraPoolMore(
  pool: MeteoraPoolDetail,
  window: MeteoraWindow,
  resolveRewardSymbol?: (mint: string) => string | null,
): MeteoraPoolMoreModel {
  const feeRows: readonly MeteoraPoolMoreKeyValueRow[] = [
    { key: 'Base fee', value: formatPoolFeePct(pool.baseFeePct) },
    { key: 'Dynamic fee now', value: formatPoolFeePct(pool.dynamicFeePct) },
    { key: 'Max fee', value: formatPoolFeePct(pool.maxFeePct) },
    { key: 'Protocol fee', value: formatPoolFeePct(pool.protocolFeePct) },
  ];
  const farmRow: MeteoraPoolMoreKeyValueRow = {
    key: 'Farm',
    value: meteoraPoolFarmValue(pool, resolveRewardSymbol),
  };
  const tokenRows: readonly MeteoraPoolMoreTokenRow[] = [
    tokenRow(pool.tokenX, pool.tokenXAmount),
    tokenRow(pool.tokenY, pool.tokenYAmount),
  ];
  const turnoverRow: MeteoraPoolMoreKeyValueRow = {
    key: `Turnover, ${window} (volume ÷ TVL)`,
    value: formatTurnover(pool.windows[window].volume, pool.tvlUsd),
  };
  const createdValue = formatCreatedDate(pool.createdAt);

  const accessibilityLabel = [
    ...feeRows.map((row) => `${row.key}: ${row.value}.`),
    `Farm: ${farmRow.value}.`,
    `Tokens: ${tokenRows.map((row) => `${row.symbol}, reserve ${row.reserveLabel}`).join('. ')}.`,
    `${turnoverRow.key}: ${turnoverRow.value}.`,
    `Pool created ${createdValue}.`,
  ].join(' ');

  return {
    feeRows,
    farmRow,
    tokenRows,
    turnoverRow,
    addressShort: shortenAddress(pool.address),
    createdValue,
    explorerUrl: `${METEORA_AG_DLMM_BASE_URL}${pool.address}`,
    accessibilityLabel,
  };
}
