import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkedContext, publicUpdates, tokenRoute } from './state';

test('token links and updates use a mint, never the ticker', () => {
  const mint = 'So11111111111111111111111111111111111111112';
  assert.equal(tokenRoute('SOL'), null);
  assert.deepEqual(tokenRoute(mint)?.params, { mint });
  const rows = [{ asset: { symbol: 'SOL' } }, { assets: [{ mint }] }, { asset: { mint } }];
  assert.deepEqual(publicUpdates({ updates: rows } as never, mint), rows.slice(1));
  assert.equal(checkedContext({ mint: 'other', rows: [], part: 'overview' } as never, mint, 'overview'), null);
});
