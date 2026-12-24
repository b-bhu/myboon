import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, precision } from './fixtures';
import { markAt, totals, rows, scenario, gross, amount, withdrawal, type Listing } from './model';
import { units } from '../trade/draft';
const markets = new Map(['X', 'Y'].map((s) => [s, { precision, stats: 100, mark: 100 } as Listing]));
test('9–10: portfolio zero, signed aggregate, missing components and unbounded ratios', () => {
  const a = fixture('A'),
    [y, x] = a.accounts!;
  assert.deepEqual(totals(a), {
    equity: 1000,
    margin: 200,
    exposure: 500,
    available: 480,
    unrealized: 5,
    leverage: 0.5,
    utilization: 25,
  });
  x.initialMarginUsd = 90;
  x.availableMarginUsd = 510;
  assert.equal(totals(a).margin, 170);
  assert.equal(totals(a).utilization, 21.25);
  assert.equal(rows([x], markets).positions[0].margin, 90);
  for (const n of [null, 0, -1]) {
    a.equityUsd = n;
    y.effectiveCollateralUsd = n;
    x.effectiveCollateralUsd = 0;
    assert.equal(totals(a).leverage, null);
    assert.equal(totals(a).utilization, null);
  }
  x.initialMarginUsd = 40;
  y.effectiveCollateralUsd = 100;
  assert.equal(totals(a).utilization, 120);
  y.margin = undefined;
  y.exposureUsd = null;
  assert.equal(totals(a).unrealized, null);
  assert.equal(totals(a).exposure, null);
  y.initialMarginUsd = null;
  assert.equal(totals(a).margin, null);
});
test('12: withdrawal requires exact capability, known positive funds and elapsed cooldown', () => {
  const a = fixture('A'),
    x = a.accounts![1];
  assert.equal(withdrawal(a), null);
  for (const head of [109, 110]) assert.equal(!withdrawal({ ...a, head }), head === 110);
  for (const withdrawalsAvailable of [false, undefined])
    assert.ok(withdrawal({ ...a, withdrawalsAvailable }));
  for (const withdrawableUsdc of [0, null])
    assert.ok(withdrawal({ ...a, accounts: [{ ...x, withdrawableUsdc }] }));
  for (const cooldownPeriodInSlots of [-1, 0.1, 11])
    assert.ok(
      withdrawal({
        ...a,
        accounts: [{ ...x, cooldownStatus: { lastDepositSlot: 100, cooldownPeriodInSlots } }],
      }),
    );
  assert.ok(withdrawal({ ...a, accounts: [{ ...x, cooldownStatus: undefined }] }));
  for (const immediate of [undefined, false]) {
    x.capabilities = {
      capabilities: { withdrawCollateral: immediate === undefined ? undefined : { immediate } },
    };
    assert.ok(withdrawal(a));
  }
});
test('20–24: raw conversion, zero filtering, bounds, long and short outcomes, explicit precedence', () => {
  const [y, x] = fixture('A').accounts!;
  y.positions.push({ ...x.positions[0], basePositionLots: '0' });
  const {
    positions: [long, short],
    positions,
  } = rows([y, x], markets, 'X');
  assert.equal(positions.length, 2);
  for (const [p, prices, want] of [
    [long, [90, 95, 100, 120, 100.25], [-15, 0, 15, 75, 15.75]],
    [short, [80, 100, 105, 110, 100.25], [50, 10, 0, -10, 9.5]],
  ] as const) {
    const bounds = scenario(p, units('100'))!;
    assert.deepEqual([bounds.low, bounds.start, bounds.high, bounds.tick].map(amount), [
      prices[0],
      100,
      prices[3],
      0.25,
    ]);
    assert.deepEqual(
      prices.map((v) => gross(p, units(String(v)))),
      want,
    );
  }
  x.triggers = [];
  x.positions[0].stopLossTriggers = [];
  assert.equal(amount(scenario(rows([x], markets).positions[0], units('100'))!.low), 85);
  x.positions[0].takeProfitTriggers.push({ ...x.positions[0].takeProfitTriggers[0], takeProfitId: '8' });
  const amb = rows([x], markets).positions[0];
  assert.ok(amb.right.ambiguous);
  assert.equal(amount(scenario(amb, units('100'))!.high), 115);
  const b = scenario(amb, units('100.25'))!;
  assert.equal((b.low % b.tick) + (b.high % b.tick), 0n);
  assert.equal(rows([x], new Map()).positions[0].entry, null);
  Object.assign(x.positions[0], { entryPriceUsd: '94.125', basePositionUnits: '4' });
  assert.equal(gross(rows([x], new Map()).positions[0], units('100')), 23.5);
});
test('order-linked conditional exits remain reports, never position bounds', () => {
  const x = fixture('A').accounts![1];
  x.positions[0].takeProfitTriggers = [];
  x.triggers = [
    {
      ...x.positions[0],
      conditionalTakeProfitTriggers: [
        {
          conditionalTakeProfitId: '91',
          status: 'active',
          trigger: {
            side: 'ask',
            triggerPriceTicks: '520',
            attachedOrderSequenceNumber: '1',
            usePercent: false,
            fillableSizeLots: '0',
          },
        },
      ],
    },
  ];
  const { positions, orders } = rows([x], markets);
  assert.equal(amount(orders.find((o) => o.id === '91')!.price), 130);
  assert.equal(positions[0].right.price, null);
  assert.equal(amount(scenario(positions[0], units('100'))!.high), 115);
});

test('23: mark age and stale flags', () => {
  const m = markets.get('X')!;
  for (const age of [-1, 120001]) assert.equal(markAt(m, 100 + age), null);
  for (const age of [30000, 30001, 120000]) assert.equal(markAt(m, 100 + age)?.stale, age > 30000);
  const future = { ...m, stats: 5100, receivedAt: 100 };
  assert.equal(markAt(future, 6100), null);
  assert.equal(markAt({ ...future, receivedAt: 6000 }, 6100)?.value, 100);
  assert.ok(markAt({ ...m, stale: true }, 100)?.stale);
  assert.equal(markAt({ ...m, stats: null }, 100), null);
});
test('25–27: typed legs, mirrors, unpositioned markets, partial limits and conflicts', () => {
  const [y, x] = fixture('A').accounts!;
  y.positions = [];
  y.triggers = [];
  const limit = x.orders[0].orders[0];
  y.orders = [
    {
      symbol: 'X',
      orders: [
        { ...limit, side: 'ask', status: 'partially_filled' },
        { ...limit, orderSequenceNumber: '2', status: 'closed' },
      ],
    },
  ];
  const p = x.positions[0];
  const trigger = {
    triggerPriceTicks: '450',
    side: 'ask',
    attachedOrderSequenceNumber: '1',
    usePercent: true,
  };
  p.conditionalTakeProfitTriggers = [{ status: 'active', conditionalTakeProfitId: '7', trigger }];
  p.conditionalStopLossTriggers = [{ status: 'active', conditionalStopLossId: '7', trigger }];
  x.triggers = [
    structuredClone(p),
    {
      ...p,
      symbol: 'Z',
      stopLossTriggers: [],
      conditionalTakeProfitTriggers: [],
      conditionalStopLossTriggers: [],
    },
  ];
  const { orders } = rows([x, y], markets);
  assert.equal(orders.length, 7);
  assert.equal(orders.filter((o) => o.parent === '1').length, 2);
  assert.equal(amount(orders.find((o) => o.child === 2)!.remaining), 1.25);
  assert.equal(orders.filter((o) => o.state === 'active').length, 7);
  x.triggers[0].takeProfitTriggers[0].status = 'closed';
  x.triggers[0].stopLossTriggers[0].status = 'novel';
  assert.equal(rows([x], markets).orders.filter((o) => o.state === 'unknown').length, 2);
});
