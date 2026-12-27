import { decimal, scale, units } from '../trade/draft';
import type { PhoenixMarket } from '../phoenix.api';
import type { Snapshot } from '../discovery/model';
import type { Account, Child } from './contract';

export type Listing = Snapshot['markets'][number] & {
  precision: PhoenixMarket['precision'];
  receivedAt?: number;
};
export type Markets = Map<string, Listing>;
export const numeric = (v?: string | number | null) =>
  v != null && String(v).trim() && Number.isFinite(Number(v)) ? Number(v) : null;
export function totals(a: Account) {
  const children = a.accounts;
  const sum = (get: (c: Child) => number | null | undefined) => {
    if (!children?.length) return null;
    let total = 0;
    for (const child of children) {
      const n = numeric(get(child));
      if (n === null) return null;
      total += n;
    }
    return total;
  };
  const equity = numeric(a.equityUsd),
    margin = sum((c) => c.initialMarginUsd),
    exposure = sum((c) => (c.exposureUsd == null ? null : Math.abs(c.exposureUsd))),
    effective = sum((c) => c.effectiveCollateralUsd);
  return {
    equity,
    margin,
    exposure,
    available: numeric(children?.find((c) => !c.subaccountIndex)?.availableMarginUsd),
    unrealized: sum((c) => numeric(c.margin?.unrealizedPnl?.ui)),
    leverage: equity && equity > 0 && exposure !== null ? exposure / equity : null,
    utilization: effective && effective > 0 && margin !== null ? (100 * margin) / effective : null,
  };
}
export function withdrawal(a: Account, includeZero = false) {
  const cross = a.accounts?.find((c) => !c.subaccountIndex),
    cd = cross?.cooldownStatus;
  if (
    !(
      a.withdrawalsAvailable === true &&
      (cross?.capabilities ?? a.capabilities)?.capabilities?.withdrawCollateral?.immediate === true
    )
  )
    return 'Withdrawals unavailable';
  if (!cross || (!(Number(cross.withdrawableUsdc) > 0) && !(includeZero && cross.withdrawableUsdc === 0)))
    return 'No verified withdrawable USDC';
  if (!cd || ![cd.lastDepositSlot, cd.cooldownPeriodInSlots].every((v) => Number.isSafeInteger(v) && v >= 0))
    return 'Withdrawal cooldown unknown';
  return a.head - cd.lastDepositSlot >= cd.cooldownPeriodInSlots ? null : 'Withdrawal cooldown active';
}
export function markAt(m: Listing | undefined, now: number) {
  const age = m?.stats == null ? Infinity : now - m.stats;
  if (
    !m?.mark ||
    (m.stats != null && m.receivedAt != null && m.stats > m.receivedAt) ||
    age < 0 ||
    age > 120000
  )
    return null;
  return { value: m.mark, age, stale: m.stale || age > 30000 };
}
function grid(m?: Listing) {
  const d = m?.precision.baseLotsDecimals,
    t = Number(m?.precision.rawTickSize);
  if (d == null || !Number.isInteger(d) || Math.abs(d) > 12) return {};
  return {
    lot: 10n ** BigInt(18 - d),
    tick: t > 0 && Number.isSafeInteger(t) ? BigInt(t) * 10n ** BigInt(12 + d) : undefined,
  };
}
function scaled(explicit: string | undefined, raw: string | undefined, factor?: bigint) {
  if (explicit != null && /^-?\d+(?:\.\d{1,18})?$/.test(explicit))
    return (explicit.startsWith('-') ? -1n : 1n) * units(explicit.replace(/^-/, ''));
  return raw && /^-?\d+$/.test(raw) && factor ? BigInt(raw) * factor : null;
}
function status(s: string) {
  switch (s?.toLowerCase().replace(/[_ -]/g, '')) {
    case 'active':
    case 'open':
    case 'resting':
    case 'partiallyfilled':
    case 'live':
      return 'active';
    case 'closed':
    case 'filled':
    case 'cancelled':
    case 'canceled':
    case 'expired':
    case 'executed':
      return 'closed';
    default:
      return 'unknown';
  }
}
export type Order = {
  key: string;
  child: number;
  symbol: string;
  side: string;
  kind: string;
  id: string;
  parent?: string;
  partial?: boolean;
  priceTicks?: string;
  sizeRemainingLots?: string;
  price: bigint | null;
  remaining: bigint | null;
  state: ReturnType<typeof status>;
  exit?: 'TP' | 'SL';
};
const types = ['takeProfit', 'stopLoss', 'conditionalTakeProfit', 'conditionalStopLoss'] as const;
function reported(c: Child, markets: Markets) {
  const orders = new Map<string, Order>();
  const child = c.subaccountIndex;
  function add(o: Order) {
    const old = orders.get(o.key);
    if (old) {
      if (
        old.priceTicks !== o.priceTicks ||
        old.sizeRemainingLots !== o.sizeRemainingLots ||
        old.price !== o.price ||
        old.side !== o.side ||
        old.state !== o.state ||
        old.parent !== o.parent ||
        old.partial !== o.partial ||
        old.remaining !== o.remaining
      ) {
        old.state = 'unknown';
        if (old.price !== o.price) old.price = null;
        if (old.remaining !== o.remaining) old.remaining = null;
        if (old.side !== o.side) old.side = 'unknown';
        if (old.parent !== o.parent) old.parent = undefined;
      }
    } else orders.set(o.key, o);
  }
  for (const { symbol, orders: limits } of c.orders) {
    const { lot, tick } = grid(markets.get(symbol));
    for (const l of limits) {
      const id = l.orderSequenceNumber,
        remaining = scaled(l.sizeRemainingUnits, l.sizeRemainingLots, lot);
      add({
        key: [child, symbol, 'limit', id].join(':'),
        symbol,
        child,
        kind: 'Limit',
        priceTicks: l.priceTicks,
        sizeRemainingLots: l.sizeRemainingLots,
        id,
        remaining,
        price: scaled(l.priceUsd, l.priceTicks, tick),
        side: l.side,
        state: l.change === 'closed' || remaining === 0n ? 'closed' : status(l.status),
      });
    }
  }
  for (const group of [...c.positions, ...(c.triggers ?? [])]) {
    const { symbol } = group,
      { tick, lot } = grid(markets.get(symbol));
    const lots = String(c.positions.find((p) => p.symbol === symbol)?.basePositionLots ?? '').replace(/^-/, '');
    for (const type of types)
      for (const leg of group[`${type}Triggers`] ?? []) {
        const id = leg[`${type}Id`],
          t = leg.trigger,
          exit = type.endsWith('Profit') ? 'TP' : 'SL';
        const kind =
          (type.startsWith('conditional') ? 'Conditional ' : '') +
          (exit === 'TP' ? 'Take profit' : 'Stop loss');
        const key = [child, symbol, type, id ?? 'unknown' + orders.size].join(':');
        add({
          key,
          id: id ?? '?',
          symbol,
          child,
          kind,
          exit,
          price: scaled(undefined, t.triggerPriceTicks, tick),
          side: t.side,
          state: id ? status(leg.status) : 'unknown',
          parent: t.attachedOrderSequenceNumber ?? undefined,
          // A single-leg cancel is still available from Wallet. Never edit a
          // partial bracket as though it covered the entire current position.
          partial:
            type.startsWith('conditional') &&
            (t.usePercent
              ? t.percent !== 100
              : !lots || t.maxSizeLots !== lots || t.fillableSizeLots !== lots || t.filledSizeLots !== '0'),
          remaining: t.usePercent === false ? scaled(undefined, t.fillableSizeLots, lot) : null,
        });
      }
  }
  return [...orders.values()].filter((o) => o.state !== 'closed');
}
export function rows(children: Child[], markets: Markets, source?: string) {
  const first = (x: { symbol: string }, y: { symbol: string }) =>
    Number(y.symbol === source) - Number(x.symbol === source);
  const orders = children.flatMap((c) => reported(c, markets)).sort(first);
  const positions = children
    .flatMap((c) =>
      c.positions.flatMap((p) => {
        const { symbol } = p,
          child = c.subaccountIndex,
          { lot, tick } = grid(markets.get(symbol)),
          quantity = scaled(p.basePositionUnits, p.basePositionLots, lot);
        const sign = quantity ?? scaled(undefined, p.basePositionLots, 1n);
        if (!sign) return [];
        const long = sign > 0n,
          margin = c.margin?.positions?.[symbol],
          liq = numeric(margin?.liquidationPrice?.ui);
        function level(exit: 'TP' | 'SL') {
          const legs = orders.filter((o) => o.child === child && o.symbol === symbol && o.exit === exit);
          const [leg] = legs;
          const price =
            legs.length === 1 &&
            leg.state === 'active' &&
            // Attached legs belong to their parent order. They may not cover
            // any of the current position, even on the same side and market.
            leg.parent == null &&
            !leg.partial &&
            leg.remaining !== 0n &&
            leg.side === (long ? 'ask' : 'bid') &&
            leg.price &&
            leg.price > 0n
              ? leg.price
              : null;
          return {
            exit,
            price,
            ambiguous: !!legs.length && !price,
            legacy: legs.some((l) => !l.kind.startsWith('Conditional ')),
          };
        }
        return [
          {
            sequence: String(p.positionSequenceNumber),
            positionLots: String(p.basePositionLots),
            key: [child, symbol, p.positionSequenceNumber].join(':'),
            symbol,
            child,
            quantity,
            long,
            tick,
            entry: scaled(p.entryPriceUsd, p.entryPriceTicks, tick),
            margin: numeric(margin?.positionInitialMargin?.ui),
            liq: liq && liq > 0 ? liq : null,
            left: level(long ? 'SL' : 'TP'),
            right: level(long ? 'TP' : 'SL'),
          },
        ];
      }),
    )
    .sort(first);
  return { positions, orders };
}
export type Position = ReturnType<typeof rows>['positions'][number];
export function validPosition(p: Position) {
  return (
    /^-?[1-9]\d*$/.test(p.positionLots) &&
    Number.isSafeInteger(Number(p.positionLots)) &&
    /^\d+$/.test(p.sequence)
  );
}

export function canEditPosition(p: Position) {
  return (
    validPosition(p) &&
    !!p.tick &&
    !!p.quantity &&
    !p.left.legacy &&
    !p.right.legacy &&
    !p.left.ambiguous &&
    !p.right.ambiguous
  );
}

export const amount = (v: bigint | null) => (v == null ? null : Number(decimal(v)));
export function gross(p: Position, price: bigint) {
  return p.quantity && p.entry && p.entry > 0n ? amount((p.quantity * (price - p.entry)) / scale) : null;
}
export function scenario(p: Position, mark: bigint) {
  const { tick, left, right } = p;
  if (!tick || !mark || gross(p, mark) == null) return null;
  const snap = (n: bigint) => ((n + tick / 2n) / tick) * tick;
  const start = snap(mark);
  const low = left.price && left.price < start ? left.price : snap((mark * 85n) / 100n) || tick;
  const high = right.price && right.price > start ? right.price : snap((mark * 115n) / 100n);
  if (!start || high <= low || !Number.isSafeInteger(Number(high / tick))) return null;
  return { low, high, start, tick };
}
