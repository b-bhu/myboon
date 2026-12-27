import type { Snapshot } from '../trade/review';
type Capabilities = { capabilities: { withdrawCollateral?: { immediate: boolean } } };
type Amount = { ui: string };
export type Trigger = {
  status: string;
  takeProfitId?: string;
  stopLossId?: string;
  conditionalTakeProfitId?: string;
  conditionalStopLossId?: string;
  trigger: {
    triggerPriceTicks: string;
    side: string;
    attachedOrderSequenceNumber?: string;
    usePercent?: boolean;
    percent?: number;
    maxSizeLots?: string;
    fillableSizeLots?: string;
    filledSizeLots?: string;
  };
};
type Exits = {
  symbol: string;
  takeProfitTriggers: Trigger[];
  stopLossTriggers: Trigger[];
  conditionalTakeProfitTriggers: Trigger[];
  conditionalStopLossTriggers: Trigger[];
};
type Position = Exits & {
  positionSequenceNumber: string;
  basePositionLots: string;
  basePositionUnits?: string;
  entryPriceTicks: string;
  entryPriceUsd?: string;
};
type Limit = {
  orderSequenceNumber: string;
  side: string;
  status: string;
  priceTicks: string;
  priceUsd?: string;
  sizeRemainingLots: string;
  sizeRemainingUnits?: string;
  change?: string;
};
export type Child = Omit<Snapshot['accounts'][number], 'orders' | 'positions'> & {
  capabilities?: Capabilities;
  cooldownStatus?: { lastDepositSlot: number; cooldownPeriodInSlots: number };
  depositedUsdc?: number;
  initialMarginUsd: number | null;
  effectiveCollateralUsd: number | null;
  exposureUsd: number | null;
  margin?: {
    withdrawableQuoteCollateral?: Amount;
    unrealizedPnl: Amount;
    positions: Record<string, { positionInitialMargin: Amount; liquidationPrice: Amount }>;
  };
  positions: Position[];
  orders: { symbol: string; orders: Limit[] }[];
  triggers: Exits[];
};
export type Account = Pick<Snapshot, 'version' | 'authority' | 'head' | 'traderPdaIndex' | 'pending'> & {
  slot?: number;
  slotIndex?: number;
  status: 'ready' | 'restricted' | 'activation_required' | 'unregistered';
  accounts?: Child[];
  equityUsd?: number | null;
  capabilities?: Capabilities;
  withdrawalsAvailable?: boolean;
};
export type Coverage = {
  status: 'complete' | 'partial' | 'empty';
  reasons: string[];
  flight: { reasons: string[] };
};
export type EventRow = {
  id: string;
  timestamp: number;
  impactUsd: string | null;
  subaccountIndex: number;
} & (
  | {
      type: 'fill';
      action: string;
      from: string | null;
      to: string | null;
      symbol: string;
      side: string;
      liquidity: string;
      quantity: string;
      priceUsd: string;
      grossUsd: string;
    }
  | { type: 'trading_fee'; symbol: string; liquidity: string; fillId: string }
  | { type: 'funding'; symbol: string }
  | { type: 'deposit' | 'withdrawal'; asset: string; amount: string | null; excessNative: string }
  | { type: 'flight_fee'; symbols: string[]; scope: string; groupId: string }
);
export type Page = { scope: 'portfolio_0'; rows: EventRow[]; coverage: Coverage; nextCursor: string | null };
