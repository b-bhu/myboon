/**
 * Phoenix (collateral-margin perps) value helpers (issue #723), moved
 * verbatim from the Expo app so the server keeps one definition:
 * - sumPhoenixPortfolioValue / toNumber / toUsd from
 *   apps/hybrid-expo/features/wallet/wallet.sources.ts (lines 188-266),
 * - sumUsd / accountSummary (+ the worstRiskLabel and statusText string
 *   helpers they lean on) from
 *   apps/hybrid-expo/features/portfolio/phoenix.portfolio.tsx (lines 1211+).
 *
 * Moves are pure: same inputs, same outputs, same rounding. toUsd's rule of
 * dividing integers of 1,000,000 or more by 1e6 is deliberately preserved
 * unchanged (tests pin the threshold); see wallet-value.test.ts.
 */

import { asRecord, asString } from '../guards.js';

function truncateMicros(ui: string): bigint | null {
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(ui)) return null;
  const [whole, fraction = ''] = ui.split('.');
  return BigInt(whole || '0') * 1_000_000n + BigInt(fraction.slice(0, 6).padEnd(6, '0'));
}

/** Truncate the original decimal before converting it to the numeric API wire.
 * Even a safe integer can lose a micro when scaled down and serialized. */
export function phoenixWithdrawalMicros(ui: unknown): bigint | null {
  if (typeof ui !== 'string') return null;
  const micros = truncateMicros(ui);
  if (micros === null || micros > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return truncateMicros(String(Number(micros) / 1e6)) === micros ? micros : null;
}

export type PhoenixTraderRecord = Record<string, unknown>;

export interface PhoenixAccountSummary {
  portfolioValue: number | null;
  collateralBalance: number | null;
  effectiveCollateral: number | null;
  withdrawable: number | null;
  unrealizedPnl: number;
  initialMargin: number | null;
  maintenanceMargin: number | null;
  accountLeverage: number | null;
  riskLabel: string;
}

function statusText(value: unknown): string {
  const text = asString(value);
  if (!text) return '--';
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function worstRiskLabel(traders: PhoenixTraderRecord[]): string {
  if (traders.some((t) => t.marginUnavailable === true)) return '--';
  const order = ['Safe', 'At Risk', 'Cancellable', 'Liquidatable', 'Backstop Liquidatable', 'High Risk'];
  let worst = 'Safe';
  for (const trader of traders) {
    const label = statusText(trader.riskTier ?? trader.riskState);
    if (!label || label === '--') continue;
    if (order.indexOf(label) > order.indexOf(worst)) worst = label;
  }
  return traders.length > 0 ? worst : '--';
}

/**
 * Phoenix equity (collateral + unrealized PnL) is reported per-trader-PDA as
 * `portfolioValue` on each record in `traders`. Mirrors the same field name
 * and USD-lots convention PhoenixProfileScreen's own (unexported) summary
 * uses, summed across every trader record for this authority.
 *
 * A V1 account with unavailable margin invalidates the portfolio total.
 * A wallet with zero trader-PDA records (never traded on Phoenix) is a
 * legitimate $0, not a failure — mirrors the same `records.length > 0` check
 * PhoenixProfileScreen's own `worstRiskLabel` uses for the same reason.
 * `null` is reserved for the genuinely ambiguous case: trader records exist
 * but none of them had a parseable `portfolioValue`, which PhoenixProfileScreen
 * itself has never had to disambiguate (it only renders once an account is
 * known to exist), but Wallet's row must, since it represents any connected
 * wallet including ones that have never touched Phoenix at all.
 */
export function sumPhoenixPortfolioValue(traders: unknown[]): number | null {
  if (traders.length === 0) return 0;
  if (traders.some((t) => asRecord(t)?.marginUnavailable === true)) return null;
  const values = traders
    .map((trader) => toUsd(asRecord(trader)?.portfolioValue))
    .filter((value): value is number => value !== null);
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0);
}

/**
 * Phoenix token amounts: on top of plain numbers and decimal strings this
 * accepts {ui} or {value, decimals} records, so it is deliberately NOT the
 * record-blind @myboon/shared/guards toNumber and keeps this name — the
 * hybrid-expo app imports it through @myboon/shared/wallet-summary (#896).
 */
export function toNumber(input: unknown): number | null {
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  const record = asRecord(input);
  if (record) {
    const ui = toNumber(record.ui);
    if (ui !== null) return ui;

    const rawValue = toNumber(record.value);
    const decimals = toNumber(record.decimals);
    if (rawValue !== null && decimals !== null) {
      const scaled = rawValue / (10 ** decimals);
      return Number.isFinite(scaled) ? scaled : null;
    }
  }
  if (typeof input !== 'string' || input.trim() === '') return null;
  const parsed = Number.parseFloat(input);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Fragile USD scaling: an integer (or dot-less string) of magnitude
 * 1,000,000 or more is treated as Phoenix raw USD-lots and divided by 1e6;
 * anything else (dot-carrying strings, {ui} records, smaller values) is used
 * as parsed. Kept unchanged; wallet-value.test.ts pins it.
 */
export function toUsd(input: unknown): number | null {
  const value = toNumber(input);
  if (value === null) return null;
  if (
    ((typeof input === 'string' && !input.includes('.')) || typeof input === 'number')
    && Math.abs(value) >= 1_000_000
  ) {
    return value / 1_000_000;
  }
  return value;
}

export function sumUsd(records: PhoenixTraderRecord[], key: string): number | null {
  if (key !== 'collateralBalance' && records.some((r) => r.marginUnavailable === true)) return null;
  const values = records
    .map((record) => toUsd(record[key]))
    .filter((value): value is number => value !== null);
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0);
}

export function accountSummary(traders: PhoenixTraderRecord[]): PhoenixAccountSummary {
  const portfolioValue = sumUsd(traders, 'portfolioValue');
  const effectiveCollateral = sumUsd(traders, 'effectiveCollateral');
  const initialMargin = sumUsd(traders, 'initialMargin');

  return {
    portfolioValue,
    collateralBalance: sumUsd(traders, 'collateralBalance'),
    effectiveCollateral,
    withdrawable: sumUsd(traders, 'effectiveCollateralForWithdrawals'),
    unrealizedPnl: sumUsd(traders, 'unrealizedPnl') ?? 0,
    initialMargin,
    maintenanceMargin: sumUsd(traders, 'maintenanceMargin'),
    accountLeverage: effectiveCollateral && effectiveCollateral > 0 && initialMargin !== null
      ? initialMargin / effectiveCollateral
      : null,
    riskLabel: worstRiskLabel(traders),
  };
}
