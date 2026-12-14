import test from 'node:test'
import assert from 'node:assert/strict'
import type { MarketHistory } from '@myboon/shared/market-data'
import type { CoingeckoClient } from '../coingecko/client.js'
import { SOL_MINT, SOL_POOL } from '@myboon/shared/latest-updates'
import { HOUR, iso, USDC_MINT } from '../coingecko/market-reads.js'
import { readActivity } from './activity.js'

const at = Date.UTC(2026,10,2)
const t = (i:number)=>iso(at+i*HOUR)
const history:MarketHistory = {instrument:'solana:pool:'+SOL_POOL,baseAddress:SOL_MINT,quoteAddress:USDC_MINT,
  from:t(0),to:t(2),currency:'USD',interval:'1h',coverage:'complete',asOf:t(2),attribution:'Data by Coingecko API',
  points:[{time:t(1),close:20,volume:7},{time:t(2),close:22,volume:null}]}
function trade(id:string,i:number,buy=true) {
  return {id,attributes:{block_timestamp:t(i),from_token_address:buy?USDC_MINT:SOL_MINT,
    to_token_address:buy?SOL_MINT:USDC_MINT,volume_in_usd:buy?'3':'4'}}
}
function client(...pages:unknown[]):CoingeckoClient {
  return {async get<T>() {return {ok:true,data:pages.shift() as T,stale:false,fetchedAt:at}}}
}
test('inclusive close, page overlap, opening observation and verified emptiness',async()=>{
  const a=trade('a',0),b=trade('b',1,false)
  const {buckets} = await readActivity(client({data:[a,b],meta:{next_cursor:'b'}},{data:[b],meta:{next_cursor:null}}),history)
  assert.deepEqual(buckets.map(v=>[v.tradeCount,v.buyUsd,v.sellUsd,v.volumeUsd]),[[2,3,4,7],[0,0,0,0]])
})
test('publication cuts the first bucket without including earlier volume',async()=>{
  const {buckets} = await readActivity(client({data:[trade('a',0),trade('b',1,false)],meta:{next_cursor:null}}),history,at+HOUR/2)
  assert.equal(buckets[0].volumeUsd,4)
  assert.equal(buckets[0].tradeCount,1)
})
test('truncated, malformed or looping pages suppress breakdowns but keep candle totals',async()=>{
  const page={data:[trade('a',0)],meta:{next_cursor:'again'}}
  for(const source of [client(page,page),client({data:[{}],meta:{next_cursor:null}}),client({data:[]})]) {
    const {buckets}=await readActivity(source,history)
    assert.deepEqual(buckets.map(b=>[b.tradeCount,b.volumeUsd,b.coverage]),[[null,7,'volume'],[null,null,'unavailable']])
  }
})
test('global OHLC does not imply trade history',async()=>{
  const result=await readActivity(client(),{...history,instrument:'coin:bitcoin',points:[history.points[1]]})
  assert.equal(result.buckets[0].coverage,'unavailable')
})
