import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPacificaActionAdapter } from './pacifica.action-core';

test('stale market and limit actions fail validation and cannot sign directly', async () => {
  const blocked = async (): Promise<never> => assert.fail('unexpected order');
  const adapter = createPacificaActionAdapter({
    address: 'wallet', signMessage: blocked, maxNotional: 1000, availableBalanceText: '100',
    symbol: 'SOL', placeOrder: blocked, placeLimitOrder: blocked, setTPSL: blocked, refresh: () => {},
  });
  for (const orderType of ['market', 'limit'] as const) {
    const body = { side: 'long' as const, orderType, limitPriceText: '100', tpPriceText: '', slPriceText: '' };
    const context = { amount: { amountValue: 20 } } as never;
    assert.match(adapter.validate(body, context)!.title, /exit only/);
    assert.equal((await adapter.submit(body, context)).status, 'rejected');
  }
});
