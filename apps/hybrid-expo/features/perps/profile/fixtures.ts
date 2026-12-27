import type { Account, Child, EventRow } from './contract';
export function fixture(authority: string): Account {
  function child(short: boolean): Child {
    const symbol = short ? 'Y' : 'X',
      side = short ? 'bid' : 'ask';
    const exits = {
      symbol,
      takeProfitTriggers: [
        { takeProfitId: '7', status: 'active', trigger: { side, triggerPriceTicks: short ? '320' : '480' } },
      ],
      stopLossTriggers: [
        { stopLossId: '7', status: 'active', trigger: { side, triggerPriceTicks: short ? '440' : '360' } },
      ],
      conditionalTakeProfitTriggers: [],
      conditionalStopLossTriggers: [],
    };
    return {
      subaccountIndex: short ? 2 : 0,
      mode: short ? 'isolated' : 'cross',
      withdrawableUsdc: short ? 0 : 25,
      availableMarginUsd: short ? 120 : 480,
      initialMarginUsd: short ? 80 : 120,
      effectiveCollateralUsd: short ? 200 : 600,
      exposureUsd: short ? 200 : 300,
      margin: {
        withdrawableQuoteCollateral: { ui: short ? '0.000000' : '25.000000' },
        unrealizedPnl: { ui: short ? '-3' : '8' },
        positions: {
          [symbol]: {
            positionInitialMargin: { ui: short ? '80' : '90' },
            liquidationPrice: { ui: short ? '125' : '60' },
          },
        },
      },
      cooldownStatus: { lastDepositSlot: 100, cooldownPeriodInSlots: 10 },
      positions: [
        {
          ...exits,
          basePositionLots: short ? '-200' : '300',
          entryPriceTicks: short ? '420' : '380',
          positionSequenceNumber: '1',
        },
      ],
      triggers: [structuredClone(exits)],
      orders: short
        ? []
        : [
            {
              symbol,
              orders: [
                {
                  orderSequenceNumber: '1',
                  side: 'bid',
                  priceTicks: '390',
                  sizeRemainingLots: '125',
                  status: 'resting',
                },
              ],
            },
          ],
    };
  }
  return {
    authority,
    version: 1,
    traderPdaIndex: 0,
    head: 110,
    slot: 109,
    status: 'ready',
    equityUsd: 1000,
    pending: null,
    accounts: [child(true), child(false)],
    withdrawalsAvailable: true,
    capabilities: { capabilities: { withdrawCollateral: { immediate: true } } },
  };
}
export const precision = { baseLotsDecimals: 2, rawTickSize: 2500, tickSize: null };
export const midnight = Date.UTC(2026, 0, 1);
export const events: EventRow[] = [
  {
    id: 'a',
    timestamp: midnight,
    type: 'fill',
    action: 'flip',
    from: 'long',
    to: 'short',
    symbol: 'X',
    side: 'sell',
    quantity: '1.5',
    priceUsd: '20',
    grossUsd: '30',
    impactUsd: '-4',
    liquidity: 'maker',
    subaccountIndex: 0,
  },
  {
    id: 'b',
    timestamp: midnight - 1,
    type: 'flight_fee',
    symbols: ['X', 'Y'],
    scope: 'shared',
    groupId: 'group',
    impactUsd: '-0.12',
    subaccountIndex: 2,
  },
  {
    id: 'c',
    timestamp: midnight - 2,
    type: 'deposit',
    asset: 'SOL',
    amount: '1.25',
    excessNative: '0',
    impactUsd: null,
    subaccountIndex: 0,
  },
];
export function protectedFixture(authority: string) {
  const account = fixture(authority);
  for (const child of account.accounts!)
    for (const group of [...child.positions, ...child.triggers]) {
      const [tp] = group.takeProfitTriggers,
        [sl] = group.stopLossTriggers;
      group.conditionalTakeProfitTriggers = [
        { status: 'active', conditionalTakeProfitId: '7', trigger: { ...tp.trigger, usePercent: true, percent: 100 } },
      ];
      group.conditionalStopLossTriggers = [
        { status: 'active', conditionalStopLossId: '7', trigger: { ...sl.trigger, usePercent: true, percent: 100 } },
      ];
      group.takeProfitTriggers = [];
      group.stopLossTriggers = [];
    }
  return account;
}
