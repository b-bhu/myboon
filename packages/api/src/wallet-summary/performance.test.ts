import test from 'node:test'
import assert from 'node:assert/strict'
import {reconcile} from './performance.js'
test('only quantities held between verified events contribute, internal moves cancel and the remainder stays visible',()=>{
  const result=reconcile({opening:'10',closing:'51',segments:[
    {quantityRaw:'1',decimals:0,from:'10',to:'12'},
    {quantityRaw:'3',decimals:0,from:'12',to:'15'},
    {quantityRaw:'1',decimals:0,from:'15',to:'17'},
  ],flows:[{kind:'internal',usd:'500'},{kind:'external',usd:'24'},{kind:'fees',usd:'-1'},{kind:'rewards',usd:'2'}]})
  assert.equal(Number(result.market),13)
  assert.equal(Number(result.unexplained),3)
  assert.equal(result.trading,null)
  const missing=reconcile({opening:null,closing:'10',segments:[],flows:[]})
  assert.equal(missing.delta,null)
  assert.equal(missing.unexplained,null)
})
