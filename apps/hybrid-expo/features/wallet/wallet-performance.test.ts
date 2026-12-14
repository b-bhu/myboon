import assert from 'node:assert/strict';
import test from 'node:test';
import {drivers,usdText} from './wallet-performance';
test('flows stay distinct and unknown comparisons do not look flat',()=>{
  assert.equal(drivers.find(([key])=>key==='external')?.[1],'External flows');
  assert.equal(usdText(null),'Unavailable');
  assert.equal(usdText('0'),'$0.00');
  assert.equal(usdText('-2',true),'−$2.00');
});
