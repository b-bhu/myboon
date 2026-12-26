import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import {
  aligned,
  check,
  decimal,
  grid,
  indicative,
  legs,
  net,
  scale,
  units,
  type Intent,
  type Leg,
  type Market,
} from './draft';

type Position = { symbol: string; basePositionLots: string; positionSequenceNumber?: string };
export type Snapshot = {
  version: number;
  authority: string;
  traderPdaIndex: number;
  slot: number;
  head: number;
  status: string;
  accounts: {
    mode: string;
    subaccountIndex: number;
    availableMarginUsd: number | null;
    withdrawableUsdc: number | null;
    positions: Position[];
    orders: { symbol: string; orders: unknown[] }[];
  }[];
  pending: null | { kind: string; expiry: number; signature?: string };
  confirmation: string | null;
  protection?: {
    status: string;
    symbol?: string;
    trader?: string;
    attachment?: string;
    conditionalId?: string;
    parent?: string;
    lots?: number;
    legs?: { kind: Leg; status: string; lots?: number }[];
  };
};
export type Plan = {
  status: string;
  side: string;
  lots: number;
  priorLots: number;
  symbol: string;
  assetId: number;
  attachment: string;
  settlement: string;
  traderPdaIndex: number;
  subaccountIndex: number;
  trader: string;
  collection: string;
  feePayer: string;
  entryTicks: number;
  entryUsd: string;
  createCollection: boolean;
  collectionRentLamports: string;
  legs: {
    kind: Leg;
    triggerUsd: string;
    triggerTicks: number;
    executionUsd: string;
    executionTicks: number;
    toleranceBps: number;
    direction: string;
    side: string;
    orderKind: string;
    reduceOnly: boolean;
  }[];
};
export type Terms = {
  account: { authority: string; traderPdaIndex: number; traderSubaccountIndex: number };
  builder: { authority: string; trader: string; feeBps: number };
  preview: {
    close?: Intent['close'];
    reduceOnly?: boolean;
    index: number;
    create: boolean;
    price: number;
    quantity: number;
    notional: number;
    allocation: number;
    protection: Plan | 'none';
    projectedLiquidationPrice: number | null;
    projectedGrossLeverage: number | null;
    projectedFreeMarginUsd: number | null;
    exchangeFeeUsd: number;
    builderFeeUsd: number;
    totalFeeUsd: number;
    settlement: string;
  };
};
export type Preview = Terms & { slot: number };
export type Build = Terms & { requiredSigners: string[]; expiry: number; unsignedTransaction: string };
export function fresh(slot: number, head: number) {
  check(
    Number.isSafeInteger(slot) && slot > 0 && Number.isSafeInteger(head) && Math.abs(head - slot) <= 32,
    'Stale Phoenix data. Refresh.',
  );
}
export function account(s: Snapshot, authority: string, closing = false) {
  check(s.version === 1 && s.authority === authority && s.traderPdaIndex === 0, 'Account mismatch');
  check(s.pending === null, 'Pending Phoenix request. Refresh after reconciliation.');
  check(
    s.status === 'ready',
    (
      {
        restricted: 'Account restricted. New trades unavailable.',
        activation_required: 'Activate your Phoenix account before trading.',
        unregistered: 'Register with Phoenix before trading.',
      } as Record<string, string>
    )[s.status] ?? 'Phoenix account unavailable',
  );
  fresh(s.slot, s.head);
  const rows = s.accounts?.filter((a) => a.subaccountIndex === 0);
  const cross = rows?.[0];
  check(
    rows?.length === 1 && cross.mode === 'cross' && Number.isFinite(cross.availableMarginUsd),
    'Trading margin unavailable',
  );
  if (!closing) check(cross.availableMarginUsd! > 0, 'No trading margin. Fund Phoenix from Wallet.');
  return cross;
}
function exposure(positions: Position[], symbol: string) {
  const message = 'Cross exposure unavailable';
  check(Array.isArray(positions) && positions.every((p) => typeof p.symbol === 'string'), message);
  const matches = positions.filter((p) => p.symbol === symbol);
  if (!matches.length) return 0;
  const raw = matches[0].basePositionLots;
  check(
    matches.length === 1 &&
      typeof raw === 'string' &&
      /^-?\d+$/.test(raw) &&
      Number.isSafeInteger(Number(raw)),
    message,
  );
  return Number(raw);
}
// Rise 0.16.2 mainnet PDA seeds, independently resolved from the active wallet.
export function addresses(authority: string, index: number) {
  const program = new PublicKey('EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih');
  const trader = PublicKey.findProgramAddressSync(
    [Buffer.from('trader'), new PublicKey(authority).toBuffer(), Buffer.from([0, index])],
    program,
  )[0];
  const collection = PublicKey.findProgramAddressSync(
    [Buffer.from('conditional_orders'), trader.toBuffer()],
    program,
  )[0];
  return { trader: trader.toBase58(), collection: collection.toBase58() };
}
function validatePlan(
  plan: Plan | 'none',
  i: Intent,
  m: Market,
  index: number,
  lots: number,
  prior: number,
  entry: string,
  tick: bigint,
) {
  const requested = legs.filter((k) => i[k] != null);
  if (!requested.length) {
    check(plan === 'none');
    return;
  }
  const problem = 'Attached exits missing or inconsistent. Review protection.';
  check(plan && plan !== 'none' && plan.status === 'proposed', problem);
  const pda = addresses(i.authority, index);
  const buy = i.side === 'long';
  check(
    plan.attachment === (i.orderType === 'limit' ? 'parent' : 'position') &&
      plan.settlement === 'pending' &&
      plan.traderPdaIndex === 0 &&
      plan.subaccountIndex === index &&
      plan.symbol === i.symbol &&
      Number.isSafeInteger(m.metadata.assetId) &&
      m.metadata.assetId! >= 0 &&
      plan.assetId === m.metadata.assetId &&
      plan.trader === pda.trader &&
      plan.collection === pda.collection &&
      plan.feePayer === i.authority &&
      typeof plan.createCollection === 'boolean' &&
      typeof plan.collectionRentLamports === 'string' &&
      /^\d+$/.test(plan.collectionRentLamports) &&
      plan.side === i.side &&
      plan.lots === lots &&
      plan.priorLots === prior &&
      (buy ? prior >= 0 : prior <= 0) &&
      units(plan.entryUsd) === units(entry) &&
      plan.entryTicks === Number(units(entry) / tick) &&
      Array.isArray(plan.legs) &&
      plan.legs.length === requested.length,
    problem,
  );
  for (const k of requested) {
    const leg = plan.legs.find((l) => l.kind === k);
    const greater = (k === 'takeProfit') === buy;
    const trigger = units(i[k]!);
    check(
      leg &&
        leg.direction === (greater ? 'greater' : 'less') &&
        leg.side === (buy ? 'sell' : 'buy') &&
        leg.orderKind === 'ioc' &&
        leg.reduceOnly === true &&
        leg.toleranceBps === (k === 'takeProfit' ? 25 : 1000) &&
        aligned(leg.triggerUsd, tick) &&
        units(leg.triggerUsd) === trigger &&
        leg.triggerTicks === Number(trigger / tick) &&
        aligned(leg.executionUsd, tick) &&
        leg.executionTicks === Number(units(leg.executionUsd) / tick) &&
        BigInt(leg.executionTicks) ===
          (buy
            ? ((trigger / tick) * (10000n - BigInt(leg.toleranceBps))) / 10000n
            : ((trigger / tick) * (10000n + BigInt(leg.toleranceBps)) + 9999n) / 10000n),
      problem,
    );
    check(greater ? trigger > units(entry) : trigger < units(entry), 'Exit must be beyond the entry bound');
  }
}
const near = (a: number, b: number) => Number.isFinite(a) && Math.abs(a - b) <= Math.abs(b) * 1e-12;
// Mirror orders.ts leverageAt including outstanding lots. Some market feeds
// omit tier boundaries, so also bind consent to unchanged cross inputs below.
function crossCap(m: Market, lots: number) {
  const tiers = m.limits?.leverageTiers;
  check(Number.isSafeInteger(lots) && lots > 0 && m.maxLeverage && m.maxLeverage >= 1);
  if (!tiers?.length || tiers.some((t) => t.maxSizeBaseLots == null)) return m.maxLeverage;
  const index = tiers.findIndex((t) => t.maxSizeBaseLots! >= lots);
  if (index < 0) return 1;
  const hi = tiers[index];
  check(hi.maxLeverage && hi.maxLeverage >= 1);
  if (index === 0) return hi.maxLeverage;
  const lo = tiers[index - 1];
  check(lo.maxLeverage && lo.maxLeverage >= 1);
  const ratio = (lots - lo.maxSizeBaseLots!) / (hi.maxSizeBaseLots! - lo.maxSizeBaseLots!);
  return Math.trunc(lo.maxLeverage + ratio * (hi.maxLeverage - lo.maxLeverage));
}
export function review(t: Terms, i: Intent, m: Market, s: Snapshot) {
  const close = i.close;
  const cross = account(s, i.authority, !!close);
  const { account: a, preview: p, builder: b } = t;
  const { tick, lot } = grid(m)!;
  const isolated = i.marginMode === 'isolated',
    buy = i.side === 'long';
  check(
    a.authority === i.authority &&
      a.traderPdaIndex === 0 &&
      a.traderSubaccountIndex === p.index &&
      Number.isInteger(p.index) &&
      p.index <= 255 &&
      (isolated ? p.index > 0 : p.index === 0) &&
      typeof p.create === 'boolean' &&
      (isolated || !p.create) &&
      p.allocation === Number(i.marginUsdc ?? 0),
  );
  if (isolated && !close)
    check(
      cross.withdrawableUsdc != null &&
        p.allocation <= cross.withdrawableUsdc &&
        p.allocation <= cross.availableMarginUsd!,
      'Insufficient withdrawable margin',
    );
  check(Number.isFinite(p.quantity) && p.quantity > 0 && Number.isFinite(p.notional) && p.notional > 0);
  const reference = i.limitPrice ?? indicative(p.notional / p.quantity, tick);
  check(aligned(reference, tick) && near(p.notional, p.quantity * Number(reference)));
  const refTicks = units(reference) / tick;
  const cap = i.limitPrice
    ? refTicks
    : buy
      ? (refTicks * 10050n) / 10000n
      : (refTicks * 9950n + 9999n) / 10000n;
  const bound = decimal(cap * tick);
  check(aligned(bound, tick) && near(p.price, Number(bound)));
  if (close) {
    const targets = s.accounts.filter((x) => x.subaccountIndex === i.subaccountIndex);
    const matches = targets[0]?.positions.filter((x) => x.symbol === i.symbol);
    check(
      targets.length === 1 &&
        matches?.length === 1 &&
        String(matches[0].positionSequenceNumber) === close.sequence &&
        String(matches[0].basePositionLots) === close.positionLots &&
        Number(close.positionLots) * (buy ? 1 : -1) < 0 &&
        Number.isSafeInteger(close.lots) &&
        close.lots <= Math.abs(Number(close.positionLots)),
      'Position changed. Reopen from Profile.',
    );
    check(
      i.reduceOnly &&
        i.orderType === 'market' &&
        p.reduceOnly &&
        !p.create &&
        p.index === i.subaccountIndex &&
        p.close?.lots === close.lots &&
        p.close.positionLots === close.positionLots &&
        p.close.sequence === close.sequence &&
        p.protection === 'none' &&
        p.projectedFreeMarginUsd === null,
      'Close terms changed. Refresh.',
    );
  }
  const amount = close ? 0n : units(i.marginUsdc ?? i.notionalUsd!) * BigInt(i.leverage ?? 1);
  const lots = close?.lots ?? Number((amount * scale) / (units(reference) * lot));
  check(
    Number.isSafeInteger(lots) && lots > 0 && near(p.quantity, Number(decimal(BigInt(lots) * lot))),
    'Executable lot count changed or below minimum',
  );
  if (!close && m.minOrderSize != null)
    check(BigInt(lots) * lot >= units(m.minOrderSize), 'Below minimum order size');
  check(
    typeof b.authority === 'string' &&
      !!b.authority &&
      typeof b.trader === 'string' &&
      !!b.trader &&
      [p.exchangeFeeUsd, p.builderFeeUsd, p.totalFeeUsd, b.feeBps].every(Number.isFinite) &&
      b.feeBps >= 0 &&
      near(p.totalFeeUsd, p.exchangeFeeUsd + p.builderFeeUsd) &&
      near(p.builderFeeUsd, (p.notional * b.feeBps) / 10000) &&
      (!!close || (Number.isFinite(p.projectedFreeMarginUsd) && p.projectedFreeMarginUsd! >= 0)),
    'Check fees and available collateral',
  );
  check(
    i.limitPrice
      ? ['pending', 'direct_then_pending_if_resting'].includes(p.settlement)
      : p.settlement === 'direct',
  );
  const prior = isolated ? 0 : exposure(cross.positions, i.symbol);
  let backing;
  if (!isolated && !close) {
    const resting = cross.orders
      .filter((row) => row.symbol === i.symbol)
      .flatMap((row) => row.orders)
      .reduce<number>((sum, o) => {
        const raw = (o as { sizeRemainingLots?: string }).sizeRemainingLots;
        check(raw != null && /^-?\d+$/.test(String(raw)), 'Check resting cross orders');
        return sum + Math.abs(Number(raw));
      }, 0);
    const cap = crossCap(m, Math.abs(prior) + resting + lots);
    const top = buy ? m.bestAsk : m.bestBid;
    const maxNotional = p.quantity * Math.max(p.price, Number(reference), top ?? 0);
    const { makerFee, takerFee } = m.fees;
    check(Number.isFinite(makerFee) && Number.isFinite(takerFee), 'Cross fee reserve unavailable');
    const reserve = maxNotional * (Math.max(0, makerFee!, takerFee!) + b.feeBps / 10000);
    check(
      cross.availableMarginUsd! >= maxNotional / cap + reserve,
      'Insufficient cross margin including fee reserve',
    );
    // The precise book top used by the server isn't echoed for resting
    // limits. Never carry its projected free margin across a backing change.
    backing = { available: cross.availableMarginUsd, resting };
  }
  validatePlan(p.protection, i, m, p.index, lots, prior, bound, tick);
  if (!i.limitPrice)
    for (const k of legs)
      if (i[k])
        check(
          (k === 'takeProfit') === buy ? units(i[k]!) > units(reference) : units(i[k]!) < units(reference),
          'Exit on wrong side of reference',
        );
  const risk = (x: number | null) =>
    Number.isFinite(x)
      ? Number(x!.toPrecision(12)).toLocaleString('en-US', { maximumFractionDigits: 18, useGrouping: false })
      : 'unavailable';
  const rows: Record<string, string> = {
    Entry:
      (buy ? 'Long ' : 'Short ') +
      i.symbol +
      ' via ' +
      i.orderType +
      ' order with ' +
      i.marginMode +
      ' margin',
    Size:
      lots +
      ' lots, ' +
      decimal(BigInt(lots) * lot) +
      ' ' +
      i.symbol +
      ' worth $' +
      decimal((BigInt(lots) * lot * units(reference)) / scale),
    Price: i.limitPrice
      ? 'Limit $' + bound + (p.settlement === 'pending' ? ' may rest' : ' may cross and rest')
      : 'Reference $' + reference + ', ' + (buy ? 'maximum' : 'minimum') + ' $' + bound + ' (50 bps)',
    Collateral: isolated
      ? (p.create ? 'Register' : 'Reuse') +
        ' child ' +
        p.index +
        ', then sync and fund ' +
        i.marginUsdc +
        ' USDC at ' +
        i.leverage +
        '×'
      : net(prior, buy ? lots : -lots) + ' with shared cross margin',
    'Entry estimate':
      'Exchange $' +
      risk(p.exchangeFeeUsd) +
      ' + Flight $' +
      risk(p.builderFeeUsd) +
      ' (' +
      b.feeBps +
      ' bps) = $' +
      risk(p.totalFeeUsd) +
      ' (' +
      p.settlement.replaceAll('_', ' ') +
      ')',
    'Projected risk':
      'Free USD ' +
      risk(p.projectedFreeMarginUsd) +
      ', leverage ' +
      risk(p.projectedGrossLeverage) +
      ', liquidation USD ' +
      risk(p.projectedLiquidationPrice),
    'Flight collector': b.trader,
    Payer: i.authority + '. Network and setup fees are extra. Amount unavailable.',
  };
  const plan = p.protection;
  if (plan !== 'none') {
    rows.Protection =
      (plan.attachment === 'parent'
        ? 'Linked to the parent order. Only filled lots are covered.'
        : 'Attached to the position. Full fill requested.') +
      ' Order size is ' +
      lots +
      ' new lots' +
      (isolated ? '' : '. Protection is shared with ' + prior + ' prior lots. Coverage can change.');
    for (const leg of plan.legs)
      rows[leg.kind === 'takeProfit' ? 'TP' : 'SL'] =
        'Mark ' +
        (leg.direction === 'greater' ? 'above' : 'below') +
        ' $' +
        leg.triggerUsd +
        ', ' +
        leg.side +
        ' ' +
        (buy ? 'floor' : 'cap') +
        ' $' +
        leg.executionUsd;
    rows.Collection =
      (plan.createCollection ? 'Create' : 'Reuse') +
      ' collection with estimated rent of ' +
      plan.collectionRentLamports +
      ' lamports';
    rows.Limits =
      'Conditional Flight fees settle pending. Reduce-only IOC may not fill. RWA bounds may be clamped. Check both exits after fills or cancellation.';
  } else rows.Protection = 'No exits requested';
  if (close) {
    delete rows.Entry;
    delete rows.Collateral;
    delete rows['Projected risk'];
    delete rows.Protection;
    rows.Fees = rows['Entry estimate'];
    delete rows['Entry estimate'];
    rows.Close =
      (buy ? 'Buy ' : 'Sell ') + i.symbol + ' to reduce only in ' + i.marginMode + ' account ' + p.index;
  }
  return { backing, rows, reference, lots, index: p.index, plan, flight: b, totalFeeUsd: p.totalFeeUsd };
}
export type Review = ReturnType<typeof review>;
