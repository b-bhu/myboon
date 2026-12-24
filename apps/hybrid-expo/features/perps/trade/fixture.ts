// Offline test fixtures. No private keys, real RPC, or broadcast.
import { PublicKey, TransactionMessage, VersionedTransaction, SystemProgram } from '@solana/web3.js';
import { Buffer } from 'buffer';
import { addresses, type Snapshot, type Build, type Plan } from './review';
import type { Intent, Market } from './draft';
const key = (n: number) => new PublicKey(new Uint8Array(32).fill(n));
export const authority = key(7).toBase58();
export const other = key(8).toBase58();
export const market = {
  venueId: 'phoenix',
  symbol: 'BTC-PERP',
  venueSymbol: 'BTC',
  baseSymbol: 'BTC',
  status: 'active',
  tradeable: true,
  maxLeverage: 10,
  limits: { leverageTiers: [{ maxLeverage: 10, maxSizeBaseLots: 10000 }] },
  fees: { makerFee: 0.0001, takerFee: 0.00035 },
  markPrice: 50000,
  bestAsk: 50000,
  bestBid: 49999.9,
  tickSize: '10',
  precision: { rawTickSize: 10, baseLotsDecimals: 4 },
  metadata: { assetId: 1, isolatedOnly: false, marketPubkey: other },
} as Market;
export function snapshot(): Snapshot {
  return {
    status: 'ready',
    version: 1,
    authority,
    traderPdaIndex: 0,
    head: 810,
    slot: 800,
    confirmation: null,
    pending: null,
    accounts: [
      {
        mode: 'cross',
        subaccountIndex: 0,
        positions: [],
        orders: [],
        availableMarginUsd: 1250,
        withdrawableUsdc: 900,
      },
    ],
  };
}
export function wire(payer = authority, additional = false, legacy = false) {
  const publicKey = new PublicKey(payer);
  const message = new TransactionMessage({
    payerKey: publicKey,
    recentBlockhash: key(9).toBase58(),
    instructions: [
      SystemProgram.transfer({
        fromPubkey: additional ? key(10) : publicKey,
        toPubkey: key(11),
        lamports: 0,
      }),
    ],
  });
  const tx = new VersionedTransaction(
    legacy ? message.compileToLegacyMessage() : message.compileToV0Message(),
  );
  return Buffer.from(tx.serialize()).toString('base64');
}
export const L: Intent = {
  authority,
  symbol: 'BTC',
  side: 'long',
  orderType: 'market',
  marginMode: 'isolated',
  marginUsdc: '100',
  leverage: 5,
  slippageBps: 50,
};
export const S: Intent = {
  authority,
  symbol: 'BTC',
  side: 'short',
  orderType: 'limit',
  marginMode: 'cross',
  notionalUsd: '500',
  limitPrice: '50000',
};
export function response(
  i: Intent,
  index = i.marginMode === 'cross' ? 0 : 1,
  prior = 0,
): Build & { slot: number } {
  const buy = i.side === 'long';
  const ref = Number(i.limitPrice ?? 50000);
  const quantity =
    Math.floor(((i.marginUsdc ? Number(i.marginUsdc) * i.leverage! : Number(i.notionalUsd)) * 10000) / ref) /
    10000;
  const notional = quantity * ref;
  const price = i.limitPrice ? ref : buy ? 50250 : 49750;
  const plan: Plan = {
    ...addresses(authority, index),
    status: 'proposed',
    side: i.side,
    lots: quantity * 10000,
    priorLots: prior,
    symbol: 'BTC',
    assetId: 1,
    attachment: i.limitPrice ? 'parent' : 'position',
    settlement: 'pending',
    traderPdaIndex: 0,
    subaccountIndex: index,
    entryUsd: String(price),
    entryTicks: price * 10,
    feePayer: authority,
    createCollection: true,
    collectionRentLamports: '26000000',
    legs: [],
  };
  for (const kind of ['takeProfit', 'stopLoss'] as const) {
    const value = i[kind];
    if (!value) continue;
    const tp = kind === 'takeProfit';
    const toleranceBps = tp ? 25 : 1000;
    const executionTicks = (buy ? Math.floor : Math.ceil)(
      (Number(value) * 10 * (10000 + (buy ? -1 : 1) * toleranceBps)) / 10000,
    );
    plan.legs.push({
      kind,
      triggerUsd: value,
      triggerTicks: Number(value) * 10,
      executionTicks,
      executionUsd: String(executionTicks / 10),
      toleranceBps,
      direction: tp === buy ? 'greater' : 'less',
      side: buy ? 'sell' : 'buy',
      orderKind: 'ioc',
      reduceOnly: true,
    });
  }
  return {
    account: { authority, traderPdaIndex: 0, traderSubaccountIndex: index },
    builder: { authority: other, trader: other, feeBps: 1 },
    preview: {
      price,
      index,
      create: index > 0,
      quantity,
      allocation: Number(i.marginUsdc ?? 0),
      notional,
      projectedLiquidationPrice: index ? 41500 : null,
      projectedGrossLeverage: index ? 5.01 : 0.4,
      projectedFreeMarginUsd: 49.5,
      exchangeFeeUsd: 0.175,
      builderFeeUsd: notional / 10000,
      totalFeeUsd: 0.175 + notional / 10000,
      settlement: i.limitPrice
        ? (buy ? ref >= 50000 : ref <= 49999.9)
          ? 'direct_then_pending_if_resting'
          : 'pending'
        : 'direct',
      protection: plan.legs.length ? plan : 'none',
    },
    slot: 810,
    requiredSigners: [authority],
    expiry: 1000,
    unsignedTransaction: wire(),
  };
}
