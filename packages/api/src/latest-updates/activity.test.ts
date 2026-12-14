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

for (const [kind, address] of [['pool', SOL_POOL], ['token', SOL_MINT]] as const) {
  test(kind + ' pages use Unix seconds and preserve the exact publication cutoff', async () => {
    const publication = at + HOUR / 2 + 789
    const before = trade('before', 0.5)
    before.attributes.block_timestamp = iso(publication - 1)
    const opening = trade('opening', 0.5)
    opening.attributes.block_timestamp = iso(publication)
    const pages = [
      { data: [trade('future', 2.5), trade('closing', 2, false), opening], meta: { next_cursor: 'next' } },
      { data: [opening, before], meta: { next_cursor: null } },
    ]
    const calls: unknown[] = []
    const source: CoingeckoClient = {
      async get<T>(path: string, query: Parameters<CoingeckoClient['get']>[1]) {
        calls.push({ path, query })
        return { ok: true, data: pages.shift() as T, stale: false, fetchedAt: at + 2 * HOUR }
      },
    }
    const result = await readActivity(source, {
      ...history, instrument: 'solana:' + kind + ':' + address,
      quoteAddress: kind === 'pool' ? USDC_MINT : undefined,
    }, publication)
    const path = '/onchain/networks/solana/' + kind + 's/' + address + '/trades/range'
    const query = {
      from: (at + HOUR / 2) / 1000, to: (at + 2 * HOUR) / 1000,
      include_anomalous: false, per_page: 100,
    }
    assert.deepEqual(calls, [{ path, query }, { path, query: { ...query, cursor: 'next' } }])
    assert.deepEqual(result.buckets.map(b => [b.tradeCount, b.buyUsd, b.sellUsd, b.volumeUsd]),
      [[1, 3, 0, 3], [1, 0, 4, 4]])
  })
}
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

test('Orca Replay fixture has aligned closes and independently verifiable shares through rewind',async()=>{
  const page1 = {data:[trade('end',3,false),trade('mid',1.5)],meta:{next_cursor:'next'}}
  const page2 = {data:[trade('mid',1.5),trade('sell',1,false),trade('open',0)],meta:{next_cursor:null}}
  const result = await readActivity(client(page1,page2),{...history,to:t(3),asOf:t(3),
    points:[...history.points,{time:t(3),volume:4,close:24}]})
  assert.equal(result.coverage,'complete')
  assert.deepEqual(result.buckets.map(b=>[b.endUtc,b.volumeUsd,b.tradeCount,b.buyUsd,b.sellUsd]),[
    [t(1),7,2,3,4],[t(2),3,1,3,0],[t(3),4,1,0,4],
  ])
  // Reusable #1235 cursor expectations: [USD, trades, buy USD, sell USD].
  assert.deepEqual([0,1,2,0].map(index=>{
    const points = result.buckets.slice(0,index+1)
    return (['volumeUsd','tradeCount','buyVolumeUsd','sellVolumeUsd'] as const).map(key=>
      points.reduce((sum,b)=>sum+b[key]!,0))
  }),[[7,2,3,4],[10,3,6,4],[14,4,6,8],[7,2,3,4]])
})

test('inconsistent quote, venue, event and direction suppress unverified breakdowns',async()=>{
  const buy = trade('a',1)
  for(const change of [{from_token_address:SOL_POOL},{pool_address:USDC_MINT},{kind:'sell'},{volume_in_usd:'0x12'},{volume_in_usd:'5'}]) {
    const data = [buy,{...buy,attributes:{...buy.attributes,...change}}]
    const result = await readActivity(client({data,meta:{next_cursor:null}}),history)
    assert.equal(result.buckets[0].coverage,'volume')
    assert.equal(result.buckets[0].tradeCount,null)
    assert.equal(result.buckets[1].coverage,'unavailable')
  }
})

test('trade request budget suppresses incomplete totals and never counts a missing page as zero',async()=>{
  let calls = 0
  const source:CoingeckoClient = {async get<T>() {
    return {ok:true,stale:false,fetchedAt:at,data:{data:[],meta:{next_cursor:String(++calls)}} as T}
  }}
  const result = await readActivity(source,history)
  assert.equal(calls,4)
  assert.deepEqual(result.buckets.map(b=>[b.volumeUsd,b.tradeCount]),[[7,null],[null,null]])
})
