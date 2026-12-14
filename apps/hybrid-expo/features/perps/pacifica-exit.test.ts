import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cancelOrder, closePosition, requestWithdrawal, setTPSL, PacificaOutcomeUnknown } from './perps.signed-api';

test('only the opposite side and full fresh size can sign a reduce-only close', async t => {
  const posts: Record<string, unknown>[] = [];
  let prompts = 0;
  const sign = async () => { prompts++; return new Uint8Array(64); };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      posts.push(JSON.parse(String(init.body)));
      return Response.json({ success: true, data: { order_id: 8 } });
    }
    const data = url.endsWith('/info') ? [{ symbol: 'SOL', lot_size: '0.01' }]
      : url.includes('/positions?') ? [{ symbol: 'SOL', side: 'bid', amount: '0.29' }]
      : url.includes('/orders?') ? [{ order_id: 7, symbol: 'SOL', stop_price: null }]
      : { available_to_withdraw: '4' };
    return Response.json({ success: true, data });
  });
  await assert.rejects(closePosition('SOL', 'bid', 0.29, 'wallet', sign), /changed/);
  await assert.rejects(closePosition('SOL', 'ask', 0.3, 'wallet', sign), /changed/);
  await assert.rejects(cancelOrder(6, 'SOL', 'wallet', sign), /changed/);
  await assert.rejects(requestWithdrawal(5, 'wallet', sign), /changed/);
  await assert.rejects(setTPSL({ symbol: 'SOL', side: 'ask' }, 'wallet', sign), /exit only/);
  assert.equal(prompts, 0);
  await closePosition('SOL', 'ask', 0.29, 'wallet', sign);
  assert.equal(posts[0].reduce_only, true);
  assert.equal(posts[0].amount, '0.29');
  assert.equal(posts[0].side, 'ask');
  await cancelOrder(7, 'SOL', 'wallet', sign);
  assert.equal(prompts, 2);
});

test('lost response after signing is unknown and cannot be treated as a safe retry', async t => {
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    if (init.method === 'POST') throw Error('network');
    return Response.json({ success: true, data: { available_to_withdraw: '20' } });
  });
  await assert.rejects(requestWithdrawal(5, 'wallet', async () => new Uint8Array(64)), PacificaOutcomeUnknown);
});
