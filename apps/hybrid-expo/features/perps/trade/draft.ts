import type { PhoenixMarket } from '../phoenix.api';

export type Side = 'long' | 'short';
export type Leg = 'takeProfit' | 'stopLoss';
export const legs: Leg[] = ['takeProfit', 'stopLoss'];
export type Exit = { unit: '%' | '$'; value: string };
export type CloseSize = { lots: number; positionLots: string; sequence: string };
export type Draft = {
  closing?: CloseSize & { subaccountIndex: number; percent: number };
  side: Side;
  orderType: 'limit' | 'market';
  marginMode: 'isolated' | 'cross';
  long: string;
  short: string;
  useBalance?: boolean;
  isolated: string;
  cross: string;
  leverage: string;
  takeProfit: Exit;
  stopLoss: Exit;
};
export type Intent = Pick<Draft, 'side' | 'orderType' | 'marginMode'> & {
  close?: CloseSize;
  reduceOnly?: true;
  subaccountIndex?: number;
  authority: string;
  symbol: string;
  marginUsdc?: string;
  leverage?: number;
  notionalUsd?: string;
  limitPrice?: string;
  slippageBps?: 50;
  takeProfit?: string;
  stopLoss?: string;
};
export type Market = PhoenixMarket;
export function check(
  value: unknown,
  message = 'Inconsistent Phoenix terms. Refresh to continue.',
): asserts value {
  if (!value) throw Error(message);
}
export const scale = 10n ** 18n;
const safe = BigInt(Number.MAX_SAFE_INTEGER);
export function units(value: string) {
  if (value.length > 40 || !/^\d+(?:\.\d{1,18})?$/.test(value)) return 0n;
  const [n, f = ''] = value.split('.');
  return BigInt(n + f.padEnd(18, '0'));
}
export function decimal(x: bigint): string {
  if (x < 0n) return '-' + decimal(-x);
  return String(x / scale) + ('.' + String(x % scale).padStart(18, '0')).replace(/\.?0+$/, '');
}
export function grid(m: Market) {
  const d = m.precision.baseLotsDecimals,
    t = Number(m.precision.rawTickSize ?? m.tickSize);
  if (d == null || !Number.isInteger(d) || Math.abs(d) > 12 || !Number.isSafeInteger(t) || t <= 0)
    return null;
  return { tick: BigInt(t) * 10n ** BigInt(12 + d), lot: 10n ** BigInt(18 - d) };
}
export function snap(raw: bigint, tick: bigint) {
  return decimal(((raw + tick / 2n) / tick) * tick);
}
// Only market data and screen coordinates enter as numbers. User values stay decimal.
export function indicative(n: number | null | undefined, tick: bigint) {
  if (!n || !Number.isFinite(n) || n <= 0) return '';
  const count = Math.round((n * 1e18) / Number(tick));
  return Number.isSafeInteger(count) && count > 0 ? decimal(BigInt(count) * tick) : '';
}
export function initial(m: Market): Draft {
  const tick = grid(m)?.tick;
  const seed = (top?: number) => (tick ? indicative(top ?? m.markPrice, tick) : '');
  return {
    side: 'long',
    orderType: 'limit',
    marginMode: 'isolated',
    isolated: '',
    cross: '',
    leverage: '1',
    long: seed(m.bestBid),
    short: seed(m.bestAsk),
    takeProfit: { unit: '%', value: '' },
    stopLoss: { unit: '%', value: '' },
  };
}
export function target(d: Draft) {
  const n = units(d[d.marginMode]);
  return /^\d{1,5}$/.test(d.leverage) ? n * BigInt(d.leverage) : 0n;
}
// The two draft amounts are sizing budgets. Cross sends only the resulting notional.
const micro = scale / 1000000n;
export function availableBudget(available?: number) {
  if (available == null || !Number.isFinite(available) || available < 0.000001) return '';
  return decimal((units(String(available)) / micro) * micro);
}
export function marginForSize(size: string, leverage: string, basePrice?: string) {
  if (!size) return '';
  const notional = basePrice === undefined ? units(size) : (units(size) * units(basePrice)) / scale;
  // Never round a typed size up to spend more margin.
  return decimal((notional / BigInt(leverage) / micro) * micro);
}
export function baseSize(notional: bigint, price: string) {
  const p = units(price);
  if (!p || !notional) return '';
  return decimal(((notional * scale) / p / 1000000n) * 1000000n);
}
export function step(value: string, tick: bigint, n: number) {
  const x = units(value) + BigInt(n) * tick;
  return x < tick ? decimal(tick) : snap(x, tick);
}
export function trigger(d: Pick<Draft, Leg | 'side'>, k: Leg, reference: string, tick: bigint) {
  const { unit, value } = d[k];
  if (!value || unit === '$') return value;
  const pct = units(value);
  if (!pct || !units(reference)) return '';
  const factor = 100n * scale + ((k === 'takeProfit') === (d.side === 'long') ? pct : -pct);
  return factor <= 0n ? '' : snap((units(reference) * factor) / (100n * scale), tick);
}
export function percent(price: string, entry: string) {
  const p = units(price),
    r = units(entry);
  return !p || !r ? '' : decimal(((p > r ? p - r : r - p) * 100n * scale) / r);
}
export function aligned(value: string, tick: bigint) {
  const n = units(value);
  return n > 0n && n % tick === 0n && n / tick <= safe;
}
export function sizing(d: Draft, m: Market, authority: string): Intent {
  const g = grid(m),
    amount = d[d.marginMode],
    isolated = d.marginMode === 'isolated';
  check(m.tradeable && m.status === 'active', 'Market unavailable');
  check(g && m.maxLeverage && m.maxLeverage >= 1, 'Market limits unavailable');
  check(isolated || m.metadata.isolatedOnly === false, 'Cross unavailable');
  check(
    amount.length <= 20 &&
      /^\d+(?:\.\d{1,6})?$/.test(amount) &&
      units(amount) > 0n &&
      units(amount) <= safe * 10n ** 12n,
    'Enter a positive amount with up to six decimals',
  );
  check(
    /^\d+$/.test(d.leverage) && Number(d.leverage) >= 1 && Number(d.leverage) <= m.maxLeverage,
    'Check leverage',
  );
  check(isolated || target(d) <= safe * micro, 'Size exceeds maximum');
  const limit = d[d.side];
  if (d.orderType === 'limit') {
    check(aligned(limit, g.tick), 'Limit must be a positive multiple of $' + decimal(g.tick));
    check(target(d) * scale >= units(limit) * g.lot, 'Below one lot');
  }
  return {
    authority,
    symbol: m.venueSymbol,
    side: d.side,
    marginMode: d.marginMode,
    orderType: d.orderType,
    ...(isolated
      ? { marginUsdc: amount, leverage: Number(d.leverage) }
      : { notionalUsd: decimal(target(d)) }),
    ...(d.orderType === 'limit' ? { limitPrice: limit } : { slippageBps: 50 }),
  };
}
export function attach(d: Draft, i: Intent, reference: string, tick: bigint) {
  const result = { ...i };
  for (const k of legs) {
    if (!d[k].value) continue;
    const v = trigger(d, k, reference, tick);
    const name = k === 'takeProfit' ? 'Take profit' : 'Stop loss';
    check(aligned(v, tick), name + ' must be a positive multiple of $' + decimal(tick));
    const above = (k === 'takeProfit') === (i.side === 'long');
    check(
      above ? units(v) > units(reference) : units(v) < units(reference),
      name + ' must be ' + (above ? 'above' : 'below') + ' entry',
    );
    result[k] = v;
  }
  return result;
}
export function net(existing: number, change: number) {
  const end = existing + change;
  check(Number.isSafeInteger(end), 'Cross exposure unavailable');
  const action = !existing
    ? 'Open'
    : !end
      ? 'Close'
      : existing * end < 0
        ? 'Flip'
        : existing * change < 0
          ? 'Reduce'
          : 'Add';
  return action + ' if filled (' + existing + ' → ' + end + ' signed lots)';
}
