import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeReady, impactLabel, termsChanged } from './swap.checks';
import type { SwapOrderResponse } from './swap.types';

const order = { route: [{ label: 'A', percent: 100 }], slippageBps: 50, priceImpactPct: 0.02,
  expiresAt: new Date(1000).toISOString(), minimumOutAmountAtomic: '100', outAmountAtomic: '105',
  fees: { providerFeeBps: 0 } } as SwapOrderResponse;

test('impact is already percentage points and requires a current, live route', () => {
  assert.equal(impactLabel(order, true, 500), '0.02%');
  assert.equal(impactLabel(order, false, 500), 'Unavailable');
  assert.equal(impactLabel({ ...order, priceImpactPct: null }, true, 500), 'Unavailable');
  assert.equal(routeReady(order, 1000), false);
  assert.equal(routeReady({ ...order, route: [] }, 500), false);
});

test('changing the tolerance, pair, floor or fees requires fresh approval', () => {
  for (const patch of [{ slippageBps: 80 }, { outputMint: 'new' }, { minimumOutAmountAtomic: '99' },
    { fees: { ...order.fees, providerFeeBps: 5 } }]) assert.equal(termsChanged(order, { ...order, ...patch }), true);
});
