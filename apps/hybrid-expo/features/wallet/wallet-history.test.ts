import assert from 'node:assert/strict';
import test from 'node:test';
import type {WalletEvent} from '@myboon/shared/wallet-summary';
import {mergeHistory,quantity,walletWindow} from './wallet-history';
test('overlapping pages preserve grouped events and exact quantities',()=>{
  const row={id:'a',at:'2026-01-01T00:00:00Z'} as WalletEvent;
  assert.equal(mergeHistory([row],[row,{...row,id:'b'}]).length,2);
  assert.equal(quantity('-100000000000000000001',9,true),'−100000000000.000000001');
  const {from,to}=walletWindow(7);
  assert.equal(Date.parse(to)-Date.parse(from),7*86400000);
});
