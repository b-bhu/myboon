import assert from 'node:assert/strict';
import test from 'node:test';
import {holdingMovement} from './portfolio-map.tiles';
import {layoutPortfolioMap} from './portfolio-map.layout';
test('area represents value, and market direction and missing quotes have distinct labels',()=>{
  const [a,b]=layoutPortfolioMap([{id:'a',valueUsd:10},{id:'b',valueUsd:10},{id:'x',valueUsd:0}],300,200);
  assert.equal(a.width*a.height,b.width*b.height);
  assert.notEqual(holdingMovement('-1','fresh').fill,holdingMovement('1','fresh').fill);
  assert.equal(new Set([holdingMovement('0','fresh').label,holdingMovement(null,'missing').label,holdingMovement('1','stale').label]).size,3);
});
