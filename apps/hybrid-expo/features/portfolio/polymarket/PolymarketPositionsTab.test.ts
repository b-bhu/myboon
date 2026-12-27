import assert from 'node:assert/strict';
import test from 'node:test';

import type { SecureClient } from '@polymarket/client';

import type { PortfolioPosition } from '@/features/polymarket/polymarket.api';
import type { PositionSellQuoteMap } from '@/features/polymarket/positionSellQuoteMap';

import { positionKey } from './polymarket.format';
import {
  buildPolymarketPositionsTab,
  type PolymarketPositionsTabProps,
} from './PolymarketPositionsTab';

const READY_CONDITION = '0xcond-ready';
const OPEN_CONDITION = '0xcond-open';

function makePosition(overrides: Partial<PortfolioPosition> = {}): PortfolioPosition {
  return {
    proxyWallet: '0xproxy',
    asset: '0xasset',
    conditionId: OPEN_CONDITION,
    size: 10,
    avgPrice: 0.5,
    currentValue: 7,
    cashPnl: 2,
    percentPnl: 40,
    curPrice: 0.7,
    title: 'Will X happen?',
    slug: 'will-x-happen',
    eventSlug: 'will-x-happen-event',
    outcome: 'Yes',
    outcomeIndex: 0,
    icon: null,
    endDate: null,
    negativeRisk: false,
    ...overrides,
  };
}

function makeProps(overrides: Partial<PolymarketPositionsTabProps> = {}): {
  props: PolymarketPositionsTabProps;
  collected: PortfolioPosition[];
  cashedOut: PortfolioPosition[];
} {
  const collected: PortfolioPosition[] = [];
  const cashedOut: PortfolioPosition[] = [];
  const props: PolymarketPositionsTabProps = {
    redeemablePositions: [],
    positions: [],
    sellQuotes: {} as PositionSellQuoteMap,
    redeemingId: null,
    redeemError: null,
    actionsDisabled: false,
    polyClient: {} as unknown as SecureClient,
    onCollect: async (position) => {
      collected.push(position);
    },
    onCashOut: (position) => {
      cashedOut.push(position);
    },
    onOpenMarket: () => {},
    ...overrides,
  };
  return { props, collected, cashedOut };
}

test('ready-to-collect rows come first with the Redeem label; open rows keep Cash out', () => {
  const { props } = makeProps({
    redeemablePositions: [makePosition({ conditionId: READY_CONDITION, currentValue: 100 })],
    positions: [makePosition({ conditionId: OPEN_CONDITION })],
  });

  const { redeemableRows, positionRows } = buildPolymarketPositionsTab(props);

  assert.equal(redeemableRows.length, 1);
  assert.match(redeemableRows[0].key, /^ready:/);
  assert.equal(redeemableRows[0].actionLabel, 'Redeem $100.00');
  assert.equal(positionRows.length, 1);
  assert.equal(positionRows[0].actionLabel, 'Cash out');
});

test('the redeeming row shows Redeeming… and is disabled; other rows stay gated by actionsDisabled', () => {
  const ready = makePosition({ conditionId: READY_CONDITION, currentValue: 100 });
  const { props } = makeProps({
    redeemablePositions: [ready],
    positions: [makePosition({ conditionId: OPEN_CONDITION })],
    redeemingId: positionKey(ready),
    actionsDisabled: true,
  });

  const { redeemableRows, positionRows } = buildPolymarketPositionsTab(props);

  assert.equal(redeemableRows[0].actionLabel, 'Redeeming…');
  assert.equal(redeemableRows[0].actionPending, true);
  // The venue shell disables the button when actionPending || actionDisabled.
  assert.equal(
    Boolean(redeemableRows[0].actionPending || redeemableRows[0].actionDisabled),
    true,
  );
  assert.equal(redeemableRows[0].actionLabel, 'Redeeming…');
  assert.equal(positionRows[0].actionDisabled, true);
  assert.equal(positionRows[0].actionLabel, 'Cash out');
});

test('after a redeem failure the row label is Retry and the tap re-runs collect', async () => {
  const ready = makePosition({ conditionId: READY_CONDITION, currentValue: 100 });
  const { props, collected } = makeProps({
    redeemablePositions: [ready],
    redeemError: { id: positionKey(ready), message: 'Relayer unreachable' },
  });

  const { redeemableRows } = buildPolymarketPositionsTab(props);

  assert.equal(redeemableRows[0].actionLabel, 'Retry');
  assert.equal(redeemableRows[0].actionPending, false);
  assert.equal(redeemableRows[0].actionDisabled, false);
  assert.equal(redeemableRows[0].subtitle, 'Relayer unreachable');
  await redeemableRows[0].onActionPress?.();
  assert.deepEqual(collected, [ready]);
});

test('an empty redeemable list after a success leaves only open rows', () => {
  const { props } = makeProps({
    positions: [makePosition({ conditionId: OPEN_CONDITION })],
  });

  const { redeemableRows, positionRows } = buildPolymarketPositionsTab(props);

  assert.deepEqual(redeemableRows, []);
  assert.equal(positionRows.length, 1);
  assert.equal(positionRows[0].actionLabel, 'Cash out');
});

test('no client or actionsDisabled disables Redeem and keeps the same collect handler', async () => {
  const ready = makePosition({ conditionId: READY_CONDITION, currentValue: 100 });

  const { props: noClient, collected: noClientCollected } = makeProps({
    redeemablePositions: [ready],
    polyClient: null,
  });
  const { redeemableRows: noClientRows } = buildPolymarketPositionsTab(noClient);
  assert.match(noClientRows[0].key, /^ready:/);
  assert.equal(noClientRows[0].actionLabel, 'Redeem $100.00');
  assert.equal(noClientRows[0].actionDisabled, true);

  const { props: gated, collected: gatedCollected } = makeProps({
    redeemablePositions: [ready],
    actionsDisabled: true,
  });
  const { redeemableRows: gatedRows } = buildPolymarketPositionsTab(gated);
  assert.equal(gatedRows[0].actionDisabled, true);

  // The gate is the disabled flag, not a second handler: the press still routes
  // to the same collect, whose own no-client/in-flight early-return guards it.
  await noClientRows[0].onActionPress?.();
  await gatedRows[0].onActionPress?.();
  assert.deepEqual(noClientCollected, [ready]);
  assert.deepEqual(gatedCollected, [ready]);
});

test('a non-finite currentValue still formats through truncateUsd as --', () => {
  const { props } = makeProps({
    redeemablePositions: [
      makePosition({ conditionId: READY_CONDITION, currentValue: Number.NaN }),
    ],
  });

  const { redeemableRows } = buildPolymarketPositionsTab(props);

  assert.equal(redeemableRows[0].value, '--');
  assert.equal(redeemableRows[0].actionLabel, 'Redeem --');
});

test('row actions identify the outcome, reject missing bids and lock all redemptions while busy', () => {
  const yes = makePosition();
  const winner = makePosition({ asset: 'won', outcome: 'No' });
  const { props } = makeProps({ positions: [yes], redeemablePositions: [winner], redeemingId: 'other' });
  const { positionRows, redeemableRows } = buildPolymarketPositionsTab(props);
  assert.equal(positionRows[0].actionDisabled, true);
  assert.match(positionRows[0].actionAccessibilityLabel!, /Cash out Will X happen. Yes/);
  assert.equal(redeemableRows[0].actionDisabled, true);
  assert.match(redeemableRows[0].actionAccessibilityLabel!, /Redeem .* Will X happen. No/);
});
