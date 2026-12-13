import assert from 'node:assert/strict';
import test from 'node:test';
import type {Holding} from '@myboon/shared/wallet-summary';
import {holdingHref,selectHolding} from './holding-detail';
test('same ticker and mint retain network origin and never guess a position',()=>{
  const rows=[{mint:'m',symbol:'SOL',assetKey:'native'},{mint:'m',symbol:'SOL',assetKey:'wrapped'}] as Holding[];
  assert.equal(selectHolding(rows,'m'),null);
  assert.equal(selectHolding(rows,'m','native'),rows[0]);
  assert.equal(selectHolding(rows,'x','native'),null);
  assert.equal(holdingHref('m','wrapped').params.assetKey,'wrapped');
});
