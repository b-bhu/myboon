import test from 'node:test'
import assert from 'node:assert/strict'
import {readPerformance,reconcile} from './performance.js'
import type {CoingeckoClient} from '../coingecko/client.js'

test('native SOL uses the global USD closes and keeps the unsupported portfolio total unknown', async () => {
  const end=Date.UTC(2025,0,1,12)
  const start=end-3600000
  const paths:string[]=[]
  const client:CoingeckoClient={async get<T>(path:string){
    paths.push(path)
    return {ok:true,stale:false,fetchedAt:end,data:[[start,50,50,50,50],[end,55,55,55,55]] as T}
  }}
  const period={solana:'owner',from:new Date(start).toISOString(),to:new Date(end).toISOString()}
  const result=await readPerformance(period,{
    asOf:period.to,events:[],gaps:[],native:{opening:2000000000n,closing:2000000000n},
  },client)
  assert.deepEqual(paths,['/coins/solana/ohlc/range'])
  assert.equal(Number(result.byPosition[0]?.market),10)
  assert.equal(result.delta,null)
})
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
