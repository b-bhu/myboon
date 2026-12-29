import { resolveCashOutNow } from '@myboon/shared/wallet-summary';
import type { OpenOrder, PortfolioData } from './polymarket.api';
import type { OrderSnapshot } from './orderLifecycle';

type AccountInput = {
  wallet: string | null;
  portfolio: PortfolioData | null;
  cashBalance: number | null;
  /** Null means the SDK could not confirm open orders. [] means none. */
  openOrders: readonly OpenOrder[] | null;
  /** All reads belong to the active wallet and session and are up to date. */
  fresh: boolean;
};

const unit = 1_000_000n;
const fromUnits = (value: bigint) => Number(value) / Number(unit);
const finite = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const amount = (value: number | null | undefined) =>
  value != null && value >= 0 ? finite(value) : null;

// SDK balances and CLOB shares use six decimals. Avoid rounding the available
// side of an order upwards at the limit of a wallet's balance.
function units(value: string | number): bigint | null {
  const match = /^(\d+)(?:\.(\d{1,6})0*)?$/.exec(String(value));
  if (!match || Number(value) > Number.MAX_SAFE_INTEGER / 1e6) return null;
  return BigInt(match[1]) * unit + BigInt((match[2] ?? '').padEnd(6, '0'));
}

function commitments(orders: readonly OpenOrder[] | null) {
  if (!orders) return null;
  const seen = new Set<string>();
  const sales = new Map<string, bigint>();
  let buys = 0n;
  for (const order of orders) {
    if (!order.id || seen.has(order.id) || !order.asset_id || !order.side) return null;
    seen.add(order.id);
    const original = units(order.original_size);
    const filled = units(order.size_matched);
    if (original === null || filled === null || filled > original) return null;
    const remaining = original - filled;
    if (order.side.toUpperCase() === 'SELL') {
      sales.set(order.asset_id, (sales.get(order.asset_id) ?? 0n) + remaining);
    } else if (order.side.toUpperCase() === 'BUY') {
      const price = units(order.price);
      if (price === null || price <= 0n || price > unit) return null;
      buys += (remaining * price + unit - 1n) / unit;
    } else return null;
  }
  return { buys, sales };
}

function verified(orders: readonly OpenOrder[] | null) {
  const snapshot = orders as OrderSnapshot | null;
  return !!snapshot && !snapshot.incomplete && (!snapshot.current || snapshot.current()) &&
    !snapshot.some(row => row.unverified || row.cancelPending);
}

/** One verified SDK holding, even when the Wallet display list was truncated. */
export function sharesAvailable(asset: string, held: string, orders: readonly OpenOrder[] | null) {
  const size = units(held);
  const holds = commitments(orders);
  if (!asset || size === null || !holds || !verified(orders)) return null;
  const locked = holds.sales.get(asset) ?? 0n;
  return locked <= size ? { free: fromUnits(size - locked), locked: fromUnits(locked) } : null;
}

/**
 * One projection of the Wallet read model. Display figures can outlive a failed
 * refresh. Only spendableCash and freeShares may be used to size a new order.
 * An absent asset is unknown, never an invitation to sell its full position.
 */
export function projectAccountOverview(input: AccountInput) {
  const { wallet, portfolio, cashBalance, openOrders, fresh } = input;
  const owner = wallet?.toLowerCase();
  const account = owner && portfolio?.address.toLowerCase() === owner ? portfolio : null;
  const summary = account?.summary;
  const current = summary?.openValue !== undefined;
  const partial = summary?.totalsPartial === true;
  const holds = commitments(account ? openOrders : null);
  const balance = account && cashBalance !== null ? units(cashBalance) : null;
  const reservedCash = holds ? fromUnits(holds.buys) : null;
  // Legacy caches held free cash and disjoint open and redeemable totals.
  // Current CLOB cash includes pending buys, and held includes all winners.
  const grossCash = balance === null ? null : current ? fromUnits(balance)
    : holds ? fromUnits(balance + holds.buys) : null;
  const availableCash = balance === null ? null : !current ? fromUnits(balance)
    : holds ? fromUnits(balance > holds.buys ? balance - holds.buys : 0n) : null;
  const readyToCollect = amount(summary?.readyToCollect);
  const marked = amount(resolveCashOutNow(account));
  const heldValue = current ? marked
    : marked !== null && readyToCollect !== null ? marked + readyToCollect : null;
  const total = partial || grossCash === null || heldValue === null ? null : grossCash + heldValue;
  const heldPnl = finite(summary?.totalPnl);
  const realizedPnl = account?.closedPositions.length ? finite(summary?.totalRealizedPnl) : null;
  const lockedShares = new Map<string, number>();
  const freeShares = new Map<string, number>();
  if (holds) {
    for (const [asset, locked] of holds.sales) lockedShares.set(asset, fromUnits(locked));
  }
  const complete = summary?.totalsPartial === false && total !== null && readyToCollect !== null &&
    heldValue !== null && readyToCollect <= heldValue + 1e-6 && heldPnl !== null && holds !== null && availableCash !== null &&
    (!current || (amount(summary.openValue) !== null && balance !== null && holds.buys <= balance));
  const spendableCash = complete && fresh && verified(openOrders) ? availableCash : null;
  if (spendableCash !== null && account && holds) {
    const winners = new Set(account.redeemablePositions.map(row => row.asset));
    for (const row of account.openOutcomes ?? account.positions) {
      if (winners.has(row.asset) || row.proxyWallet.toLowerCase() !== owner) continue;
      const size = units(row.size);
      const locked = holds.sales.get(row.asset) ?? 0n;
      if (size !== null) freeShares.set(row.asset, fromUnits(size > locked ? size - locked : 0n));
    }
  }
  return {
    grossCash, reservedCash, availableCash, heldValue, readyToCollect,
    total, heldPnl, realizedPnl, partial, complete, spendableCash, freeShares, lockedShares,
  };
}

export type AccountOverview = ReturnType<typeof projectAccountOverview>;
