import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyPolymarketUserEvent,
  attemptUserStreamRecovery,
  DEGRADED_USER_STREAM_POLL_MS,
  recordUserStreamConnected,
  recordUserStreamLoss,
  recordUserStreamStable,
  userStreamRetryDelay,
} from './usePolymarketUserStream';
import type { OpenOrder } from './polymarket.api';

const order: OpenOrder = {
  id: 'order-1',
  status: 'live',
  market: 'condition',
  asset_id: 'token',
  side: 'BUY',
  original_size: '10',
  size_matched: '0',
  price: '0.5',
  outcome: 'Yes',
  created_at: 1,
  order_type: 'GTC',
};

test('user trade events reconcile partial and complete fills by order ID', () => {
  const partial = applyPolymarketUserEvent([order], {
    topic: 'user',
    type: 'trade',
    payload: { id: 'trade-1', takerOrderId: 'order-1', size: '4', status: 'TRADE_STATUS_MATCHED' },
  });
  assert.equal(partial[0]?.size_matched, '4');

  const repeatedStatus = applyPolymarketUserEvent(partial, {
    topic: 'user',
    type: 'trade',
    payload: { id: 'trade-1', takerOrderId: 'order-1', size: '4', status: 'TRADE_STATUS_CONFIRMED' },
  });
  assert.equal(repeatedStatus[0]?.size_matched, '4');

  const complete = applyPolymarketUserEvent(repeatedStatus, {
    topic: 'user',
    type: 'trade',
    payload: { id: 'trade-2', takerOrderId: 'order-1', size: '6', status: 'TRADE_STATUS_MINED' },
  });
  assert.deepEqual(complete, []);
});

test('user cancellation events remove the matching open order', () => {
  assert.deepEqual(applyPolymarketUserEvent([order], {
    topic: 'user',
    type: 'order',
    payload: { id: 'order-1', orderEventType: 'CANCELLATION' },
  }), []);
});

test('cumulative order and REST sizes never add the same trade twice without associate_trades', () => {
  const update = {
    topic: 'user', type: 'order',
    payload: {
      id: order.id, assetId: 'position', conditionId: 'market-id',
      originalSize: '10', sizeMatched: '6', price: '0.52', side: 'BUY',
    },
  };
  const taker = {
    topic: 'user', type: 'trade',
    payload: { id: 't1', takerOrderId: order.id, size: '6', status: 'MATCHED' },
  };
  const partial = applyPolymarketUserEvent([], update);
  assert.equal(partial[0]?.asset_id, 'position');
  assert.equal(partial[0]?.market, 'market-id');
  assert.equal(applyPolymarketUserEvent(partial, taker)[0]?.size_matched, '6');
  const restored = applyPolymarketUserEvent([{ ...order, size_matched: '6' }], taker);
  assert.equal(restored[0]?.size_matched, '6');
  const stale = applyPolymarketUserEvent(restored, { ...update, payload: { ...update.payload, sizeMatched: '2' } });
  assert.equal(stale[0]?.size_matched, '6');
  const maker = {
    topic: 'user', type: 'trade',
    payload: { id: 't2', makerOrders: [{ orderId: order.id, matchedAmount: '4' }] },
  };
  assert.deepEqual(applyPolymarketUserEvent(stale, maker), []);
});

test('failed settlements cannot close a maker or taker order in either SDK or wire format', () => {
  const maker = { ...order, id: 'order-2', side: 'SELL' };
  const open = [order, maker];
  for (const status of ['TRADE_STATUS_FAILED', 'FAILED']) {
    assert.deepEqual(applyPolymarketUserEvent(open, {
      topic: 'user', type: 'trade',
      payload: {
        id: 't1', status, size: '10', takerOrderId: order.id,
        makerOrders: [{ orderId: maker.id, matchedAmount: '10' }],
      },
    }), open);
  }
});

test('unidentifiable fill updates cannot close an order', () => {
  assert.deepEqual(applyPolymarketUserEvent([order], {
    topic: 'user', type: 'trade',
    payload: { status: 'TRADE_STATUS_MATCHED', size: '10', takerOrderId: order.id },
  }), [order]);
});

test('terminal order updates remove a partial and a delayed update cannot put it back', () => {
  const payload = {
    id: order.id, assetId: 'position', conditionId: 'condition',
    originalSize: '10', sizeMatched: '3', side: 'BUY', price: '0.5',
  };
  const live = applyPolymarketUserEvent([], {
    type: 'order', payload: { ...payload, orderEventType: 'PLACEMENT', status: 'LIVE' },
  });
  assert.equal(live.length, 1);
  assert.equal(applyPolymarketUserEvent(live, {
    type: 'order', payload: { ...payload, orderEventType: 'UPDATE', status: 'MATCHED' },
  })[0].size_matched, '3', 'a partial GTC can still rest');
  for (const status of ['CANCELED', 'CANCELED_MARKET_RESOLVED', 'INVALID', 'MATCHED']) {
    const closed = applyPolymarketUserEvent(live, {
      type: 'order', payload: { ...payload, orderEventType: 'UPDATE', status,
        sizeMatched: status === 'MATCHED' ? '10' : '3' },
    });
    assert.deepEqual(closed, []);
    assert.deepEqual(applyPolymarketUserEvent(closed, {
      type: 'order', payload: { ...payload, orderEventType: 'UPDATE', status: 'LIVE' },
    }), []);
  }
});

test('user stream retries use capped exponential backoff with jitter', () => {
  const midpoint = () => 0.5;
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((attempt) => userStreamRetryDelay(attempt, midpoint)),
    [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000],
  );
  assert.equal(userStreamRetryDelay(20, () => 1), 30_000);
  assert.equal(DEGRADED_USER_STREAM_POLL_MS, 30_000);
});

test('repeated connection failures request only one resync at reconnect', () => {
  let recovery = { attempt: 0, needsResync: false };
  recovery = recordUserStreamLoss(recovery);
  recovery = recordUserStreamLoss(recovery);
  recovery = recordUserStreamLoss(recovery);
  assert.deepEqual(recovery, { attempt: 3, needsResync: true });

  const connected = recordUserStreamConnected(recovery);
  assert.equal(connected.shouldResync, true);
  assert.deepEqual(connected.state, { attempt: 3, needsResync: true });
  assert.equal(recordUserStreamConnected(connected.state).shouldResync, true);
  assert.deepEqual(recordUserStreamStable(connected.state), { attempt: 0, needsResync: true });
});

test('reconnect stays pending and degraded when REST resync rejects, then retries', async () => {
  const pending = recordUserStreamLoss({ attempt: 0, needsResync: false });
  let refreshAttempts = 0;
  const rejected = await attemptUserStreamRecovery(pending, [async () => {
    refreshAttempts += 1;
    throw new Error('REST unavailable');
  }]);
  assert.equal(rejected.succeeded, false);
  assert.equal(rejected.status, 'degraded');
  assert.equal(rejected.state.needsResync, true);

  const recovered = await attemptUserStreamRecovery(rejected.state, [async () => {
    refreshAttempts += 1;
  }]);
  assert.equal(recovered.succeeded, true);
  assert.equal(recovered.status, 'live');
  assert.equal(recovered.state.needsResync, false);
  assert.equal(refreshAttempts, 2);
});
