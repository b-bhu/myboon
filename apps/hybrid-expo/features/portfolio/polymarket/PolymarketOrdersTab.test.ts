/**
 * buildPolymarketOrdersTab — open-order row labels and fill display (#847):
 * "Cancel order" / "Cancelling…" / "Requested" / "Retry", the {n}% filled
 * caption fields, and the null fill behaviour. The react-native-free builder
 * is imported directly under tsx --test.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import type { OpenOrder } from '@/features/polymarket/polymarket.api';

import { buildPolymarketOrdersTab } from './PolymarketOrdersTab';

function makeOrder(overrides: Partial<OpenOrder> = {}): OpenOrder {
  return {
    id: 'order-1',
    status: 'waiting',
    market: 'Buy Yes · Fed cuts in Dec',
    asset_id: '0xasset',
    side: 'BUY',
    original_size: '40',
    size_matched: '0',
    price: '0.38',
    outcome: 'Yes',
    created_at: 1_700_000_000,
    order_type: 'LIMIT',
    ...overrides,
  };
}

type BuilderProps = Parameters<typeof buildPolymarketOrdersTab>[0];
function makeProps(overrides: Partial<BuilderProps> = {}): BuilderProps {
  return {
    sortedOrders: [makeOrder()],
    cancellingId: null,
    cancelError: null,
    actionsDisabled: false,
    onCancel: async () => {},
    ...overrides,
  };
}

test('the idle action is Cancel order with a 0% filled bar; the tap cancels this order', async () => {
  const cancelled: string[] = [];
  const { orderRows } = buildPolymarketOrdersTab(
    makeProps({ onCancel: async (orderId) => { cancelled.push(orderId); } }),
  );

  assert.equal(orderRows[0].actionLabel, 'Cancel order');
  assert.equal(orderRows[0].actionPending, false);
  assert.equal(orderRows[0].actionDisabled, false);
  assert.equal(orderRows[0].fillPercent, 0);
  assert.equal(orderRows[0].fillLabel, '0% filled');
  assert.match(orderRows[0].subtitle ?? '', /^38¢ · /);
  await orderRows[0].onActionPress?.();
  assert.deepEqual(cancelled, ['order-1']);
});

test('while the cancel is in flight the action is Cancelling… and disabled', () => {
  const { orderRows } = buildPolymarketOrdersTab(makeProps({ cancellingId: 'order-1' }));

  assert.equal(orderRows[0].actionLabel, 'Cancelling…');
  assert.equal(orderRows[0].actionPending, true);
  // The venue shell disables the button when actionPending || actionDisabled.
  assert.equal(
    Boolean(orderRows[0].actionPending || orderRows[0].actionDisabled),
    true,
  );
});

test('cancel_requested stays Requested and disabled even with a cancelError present', () => {
  const { orderRows } = buildPolymarketOrdersTab(makeProps({
    sortedOrders: [makeOrder({ status: 'cancel_requested' })],
    cancelError: { id: 'order-1', message: 'Relayer unreachable' },
  }));

  assert.equal(orderRows[0].actionLabel, 'Requested');
  assert.equal(orderRows[0].actionDisabled, true);
});

test('a cancel failure for this order makes the action Retry and enabled; it re-runs handleCancel', async () => {
  const cancelled: string[] = [];
  const { orderRows } = buildPolymarketOrdersTab(makeProps({
    cancelError: { id: 'order-1', message: 'Polymarket did not cancel this order.' },
    onCancel: async (orderId) => { cancelled.push(orderId); },
  }));

  assert.equal(orderRows[0].actionLabel, 'Retry');
  assert.equal(orderRows[0].actionPending, false);
  assert.equal(orderRows[0].actionDisabled, false);
  await orderRows[0].onActionPress?.();
  assert.deepEqual(cancelled, ['order-1']);

  // Another order's failure does not relabel this row.
  const { orderRows: other } = buildPolymarketOrdersTab(makeProps({
    cancelError: { id: 'order-2', message: 'Network error' },
  }));
  assert.equal(other[0].actionLabel, 'Cancel order');
});

test('actionsDisabled disables Cancel order and Retry', () => {
  const disabledIdle = buildPolymarketOrdersTab(makeProps({ actionsDisabled: true }));
  const disabledRetry = buildPolymarketOrdersTab(makeProps({
    actionsDisabled: true,
    cancelError: { id: 'order-1', message: 'Network error' },
  }));

  assert.equal(disabledIdle.orderRows[0].actionLabel, 'Cancel order');
  assert.equal(disabledIdle.orderRows[0].actionDisabled, true);
  assert.equal(disabledRetry.orderRows[0].actionLabel, 'Retry');
  assert.equal(disabledRetry.orderRows[0].actionDisabled, true);
});

test('a partial order shows 25% filled and unparseable sizes show no fill fields', () => {
  const partial = buildPolymarketOrdersTab(makeProps({
    sortedOrders: [makeOrder({ market: 'Sell Lakers win', price: '0.70', original_size: '60', size_matched: '15' })],
  }));
  assert.equal(partial.orderRows[0].fillPercent, 25);
  assert.equal(partial.orderRows[0].fillLabel, '25% filled');
  assert.match(partial.orderRows[0].subtitle ?? '', /^70¢ · /);

  const unparseable = buildPolymarketOrdersTab(makeProps({
    sortedOrders: [makeOrder({ original_size: '0' })],
  }));
  assert.equal(unparseable.orderRows[0].fillPercent, undefined);
  assert.equal(unparseable.orderRows[0].fillLabel, undefined);

  const nonNumeric = buildPolymarketOrdersTab(makeProps({
    sortedOrders: [makeOrder({ original_size: '', size_matched: 'abc' })],
  }));
  assert.equal(nonNumeric.orderRows[0].fillPercent, undefined);
  assert.equal(nonNumeric.orderRows[0].fillLabel, undefined);

  // The reserved note data is unchanged: total across the open orders.
  assert.equal(partial.reservedTotal !== null, true);
  assert.equal(buildPolymarketOrdersTab(makeProps({ sortedOrders: [] })).reservedTotal, null);
});
